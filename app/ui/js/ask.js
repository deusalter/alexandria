/* Asking an agent. A question is asked beside what it is about, the answer comes back there, and the two grow down
   the margin (mind/dialogue.js). Everything said is in the archive's summons/ as it is said; closing loses nothing. */
import { A, AGENTS, agentName, api, putSummons, refresh } from './archive.js';
import { arrangeOnRedraw, arrangeOpen, arrangeState, closeArrange, handName, ordersCome, shouldArrange, startArrange, takeUpMorning } from './arrange.js';
import { emit, on, onFiles } from './bus.js';
import { addressee, blockIn, cameFrom, giveBack, marginPage, settleCard, takeCardAway, unfolds, withoutHandle } from './card.js';
import { h, lead } from './dom.js';
import { inlineMarkdownHtml, plainLine } from './plain-markdown.js';
import { slip } from './errands.js';
import { hand } from './hand.js';
import { dialogue, exchanges, twoOf } from './mind/dialogue.js';
import { keeps } from './mind/keeping.js';
import { travel } from './mind/travel.js';
import { agentGloss, said } from './page.js';
import { announce, inOneBreath, toast } from './pieces.js';
import { go, hrefFor, lastText } from './router.js';
import { offerSkills } from './project-rules.js';
import { pendingRename, state } from './state.js';
import { store } from './store.js';
import { askServer, newRun, stopRun } from './stream.js';
import { openLeaf } from './leaf.js';
import { dismissRailPeek } from './rail.js';
import { calm, clearGhosts, leaveAndRemove, leaveGhost, pressClosed, registerOverlay } from './overlay.js';
import { chosenModel, closeModelPicker, escalatedKinds, rememberEscalation } from './models.js';
import { addressedAgent, agentListNow, fetchAgents, hasAnySignedOut, invalidateAgents, isAgentSignedOut, knownAgentList, pickAgent, readyAgents, signedOutNotice, unresolvedHandleNotice, usableAgents } from './yours.js';
import { headOf, offsetAt, rangeOf as spanOf, runs } from '../reader/offsets.js';

/* The open dialogue, or null: { about, at, mark, view, id, turns, crux, run, out, from }. about is what it asks about
   (passage()), at where it stands, id and turns the conversation as the archive has it, run what is being waited for,
   from where the keyboard was. */
let open = null;
let redrawing = null; // pending askOnRedraw re-mount waiting on its rAF
let leavingAsk = null; // finish handle for a closing dock/ghost still gliding out
const finishLeaving = () => { const h = leavingAsk; leavingAsk = null; h?.finish(); };
const DRAFTS_KEY = 'ask.drafts';
const FAILED_KEY = 'ask.failed';
const MAX_DRAFTS = 40;
const memoryDrafts = new Map();
const memoryFailed = new Map();
let unloading = false;
if (typeof addEventListener === 'function') {
  for (const ev of ['beforeunload', 'pagehide']) addEventListener(ev, () => { unloading = true; });
}
const holds = (words, question) => Boolean(question) && ('\n' + words.trim() + '\n').includes('\n' + question + '\n');
const joinDraft = (...parts) => {
  let out = '';
  for (const raw of parts) {
    const p = String(raw || '').trim();
    if (!p) continue;
    if (!out) out = p;
    else if (!holds(out, p)) out = out + '\n' + p;
  }
  return out;
};
/** Among words of yours, a question that stands there on lines of its own; and those words without it. */
const without = (words, question) => (holds(words, question) ? ('\n' + words.trim() + '\n').replace('\n' + question + '\n', () => '\n').trim() : words);
const decodePart = s => { try { return decodeURIComponent(s); } catch { return s; } };
function memoryKeyOf(about) {
  if (about?._memKey) return about._memKey;
  const place = about?.place || state.route?.surface || '';
  const arg = state.route?.surface === place ? (state.route?.arg || '') : '';
  const key = arg ? `${place}/${arg}` : (place || 'page');
  if (about && typeof about === 'object') about._memKey = key;
  return key;
}
function draftKeyOf(about) {
  if (!about) return '';
  const place = about.place || state.route?.surface || '';
  if (place === 'reader') {
    const book = wholeOf(about);
    const id = book?.id || (about.textId && (A.get(about.textId)?.workId || about.textId)) || about.ref || '';
    return id ? `reader:${id}` : '';
  }
  if (place === 'studio') {
    const ch = (about.textId && (A.typeOf(about.textId) === 'chapter' || about.textId.includes('/')) ? about.textId : '')
      || (about.P?.id && (A.typeOf(about.P.id) === 'chapter' || about.P.id.includes('/')) ? about.P.id : '');
    if (ch) return `studio:${ch}`;
    const ms = wholeOf(about)?.id
      || (about.ref && /^ms-/.test(about.ref) ? about.ref : '')
      || (state.route?.surface === 'studio' && state.route.arg && !/^(?:projects|new|folder\/)/.test(state.route.arg) ? state.route.arg : '');
    return ms ? `studio:${ms}` : '';
  }
  if (place === 'human-memory') {
    let target = about.ref || about.of?.ref || '';
    if (!target && about.P?.path) target = 'note:' + about.P.path;
    if (!target && state.route?.surface === 'human-memory') {
      const arg = state.route.arg || '';
      if (arg.startsWith('n/') && arg.length > 2) target = 'note:' + decodePart(arg.slice(2));
      else if (arg.startsWith('f/') && arg.length > 2) target = 'note-folder:' + decodePart(arg.slice(2));
      else if (arg && A.get(arg)) target = arg;
    }
    if (!target && state.about?.ref) target = state.about.ref;
    return target ? `human-memory:${target}` : '';
  }
  if (place === 'morning') return '';
  const target = about.ref || about.of?.ref
    || (Array.isArray(about.refs) && about.refs.length ? [...about.refs].sort().join(',') : '')
    || (place && state.route?.surface === place && state.route.arg && A.get(state.route.arg) ? state.route.arg : '');
  return place && target ? `${place}:${target}` : '';
}
function draftSlotOf(about) {
  const key = draftKeyOf(about);
  if (key) return { persist: true, key };
  return { persist: false, key: memoryKeyOf(about) };
}
const sameSlot = (a, b) => Boolean(a && b && a.persist === b.persist && a.key === b.key);
function readDraftMap() {
  const raw = store.get(DRAFTS_KEY, null);
  return raw && typeof raw === 'object' && !Array.isArray(raw) ? { ...raw } : {};
}
function writeDraftMap(map, { immediate = false } = {}) {
  const keys = Object.keys(map);
  if (keys.length > MAX_DRAFTS) {
    for (const k of keys.slice(0, keys.length - MAX_DRAFTS)) delete map[k];
  }
  store.set(DRAFTS_KEY, Object.keys(map).length ? map : null, immediate ? { immediate: true } : undefined);
}
function getDraft(slot) {
  if (!slot || !slot.key) return '';
  if (!slot.persist) return memoryDrafts.get(slot.key) || '';
  const map = readDraftMap();
  return typeof map[slot.key] === 'string' ? map[slot.key] : '';
}
function readFailedMap() {
  const raw = store.get(FAILED_KEY, null);
  return raw && typeof raw === 'object' && !Array.isArray(raw) ? { ...raw } : {};
}
function writeFailedMap(map, { immediate = false } = {}) {
  const keys = Object.keys(map);
  if (keys.length > MAX_DRAFTS) {
    for (const k of keys.slice(0, keys.length - MAX_DRAFTS)) delete map[k];
  }
  store.set(FAILED_KEY, Object.keys(map).length ? map : null, immediate ? { immediate: true } : undefined);
}
function getFailed(slot) {
  if (!slot || !slot.key) return null;
  const rec = slot.persist ? readFailedMap()[slot.key] : memoryFailed.get(slot.key);
  return rec && typeof rec === 'object' && typeof rec.question === 'string' && rec.question.trim() ? rec : null;
}
function setFailed(slot, rec, { immediate = false } = {}) {
  if (!slot || !slot.key) return;
  const q = String(rec?.question || '').trim();
  if (!q) return clearFailed(slot, { immediate });
  const agents = Array.isArray(rec?.agents) ? [...new Set(rec.agents.filter(Boolean))] : [];
  const entry = {
    question: q,
    agent: rec.agent || agents[0] || null,
    ...(agents.length > 1 ? { agents } : {}),
    error: String(rec.error || '').trim(),
    ...(rec.errorCode ? { errorCode: rec.errorCode } : {}),
    ...(rec.shut ? { shut: rec.shut } : {}),
    ...(rec.leftOut ? { leftOut: rec.leftOut } : {}),
    at: rec.at || new Date().toISOString(),
  };
  if (!slot.persist) {
    memoryFailed.set(slot.key, entry);
    return;
  }
  const map = readFailedMap();
  delete map[slot.key];
  map[slot.key] = entry;
  writeFailedMap(map, { immediate });
}
function clearFailed(slot, { immediate = false } = {}) {
  if (!slot || !slot.key) return;
  if (!slot.persist) {
    memoryFailed.delete(slot.key);
    return;
  }
  const map = readFailedMap();
  if (!(slot.key in map)) return;
  delete map[slot.key];
  writeFailedMap(map, { immediate });
}
function setDraft(slot, words, { immediate = false } = {}) {
  if (!slot || !slot.key) return;
  const clean = String(words || '').trim();
  const fail = getFailed(slot);
  if (fail && (!clean || !holds(clean, fail.question))) clearFailed(slot, { immediate });
  if (!slot.persist) {
    if (clean) memoryDrafts.set(slot.key, clean);
    else memoryDrafts.delete(slot.key);
    return;
  }
  const map = readDraftMap();
  if (!clean) {
    if (!(slot.key in map)) return;
    delete map[slot.key];
  } else {
    if (map[slot.key] === clean) return;
    delete map[slot.key];
    map[slot.key] = clean;
  }
  writeDraftMap(map, { immediate });
}
const draftFor = about => getDraft(draftSlotOf(about));
const failedFor = about => getFailed(draftSlotOf(about));
function syncKept(o) {
  const line = o?.view?.el?.querySelector?.('.dl-line');
  if (!line) return;
  if (!o.skipDraft && draftSlotOf(o.about).persist) line.dataset.kept = 'yes';
  else delete line.dataset.kept;
}
keeps(async () => {
  if (open && !open.skipDraft && draftSlotOf(open.about).persist) {
    saveBoxDraft(open, open.view.words, open.refusedDraft || '', { immediate: false });
  }
  if (quickHeld && quickAbout && draftSlotOf(quickAbout).persist) {
    const pending = quickHeld.draftToKeep?.();
    if (pending) {
      const slot = draftSlotOf(quickAbout);
      if (pending.editing) {
        const combined = joinDraft(quickHeld.extra, pending.words);
        if (combined) setDraft(slot, combined, { immediate: false });
        else if (pending.clear) setDraft(slot, '', { immediate: false });
      } else if (pending.words) {
        const cur = getDraft(slot);
        setDraft(slot, joinDraft(pending.words, without(cur, pending.words)), { immediate: false });
      }
    }
  }
  try {
    await Promise.all([store.flush(DRAFTS_KEY), store.flush(FAILED_KEY)]);
    return true;
  } catch {
    return false;
  }
});
function loadDraftInto(o) {
  if (!o || o.skipDraft) return '';
  const d = draftFor(o.about);
  if (d) o.hadDraft = true;
  return d;
}
function saveBoxDraft(o, typedWords, refusedWords = '', { immediate = true } = {}) {
  if (!o || o.skipDraft) return;
  const slot = draftSlotOf(o.about);
  if (!slot.key) return;
  const combined = joinDraft(holds(joinDraft(o.extra, typedWords), refusedWords) ? '' : refusedWords, o.extra, typedWords);
  if (combined) {
    o.hadDraft = true;
    setDraft(slot, combined, { immediate });
  } else if (o.hadDraft) {
    setDraft(slot, '', { immediate });
    o.hadDraft = false;
  }
}
/** Your question got no answer: it is kept among what you have not sent, before your other words. */
function keepRefused(o, question, failInfo = null) {
  o.refusedDraft = question;
  if (open === o) saveBoxDraft(o, o.view.words, question);
  else unsaidFor(o.about, question); // closed meanwhile: what you had typed stays, also if another box is open on this slot
  if (failInfo) setFailed(draftSlotOf(o.about), { question, ...failInfo }, { immediate: true });
}
/** The server has your question now: only that leaves what you have not sent. */
function dropAsked(o, question) {
  const slot = draftSlotOf(o.about), kept = slot.key ? getDraft(slot) : '';
  const fail = getFailed(slot);
  if (fail && (fail.question === question || holds(question, fail.question))) clearFailed(slot, { immediate: true });
  if (holds(kept, question)) setDraft(slot, without(kept, question), { immediate: true });
}
function unsaidFor(about, ...words) {
  const slot = draftSlotOf(about);
  const added = joinDraft(...words);
  if (!slot.key || !added) return;
  if (open && !open.skipDraft && sameSlot(draftSlotOf(open.about), slot)) {
    open.extra = joinDraft(added, without(open.extra, added));
    open.hadDraft = true;
    setDraft(slot, joinDraft(open.extra, open.view.words), { immediate: true });
    return;
  }
  if (quickHeld && quickAbout && quickHeld.isEditing?.() && sameSlot(draftSlotOf(quickAbout), slot)) {
    quickHeld.extra = joinDraft(added, without(quickHeld.extra, added));
    setDraft(slot, joinDraft(quickHeld.extra, quickHeld.draftToKeep?.()?.words || ''), { immediate: true });
    return;
  }
  setDraft(slot, joinDraft(added, without(getDraft(slot), added)), { immediate: true });
}
function pruneArchiveDrafts() {
  if (!A || !Array.isArray(A.works)) return;
  const map = readDraftMap();
  let changed = false;
  for (const key of Object.keys(map)) {
    const colon = key.indexOf(':');
    if (colon < 0) { delete map[key]; changed = true; continue; }
    const place = key.slice(0, colon), target = key.slice(colon + 1);
    if (!target) { delete map[key]; changed = true; continue; }
    if ((place === 'reader' || place === 'library') && /^w-/.test(target) && !A.get(target)) {
      delete map[key]; changed = true;
    } else if (place === 'studio' && /^ms-/.test(target) && !A.get(target)) {
      delete map[key]; changed = true;
    } else if (place === 'human-memory' && /^h-/.test(target) && !A.get(target)) {
      delete map[key]; changed = true;
    }
  }
  if (changed) writeDraftMap(map, { immediate: true });
  const fMap = readFailedMap();
  let fChanged = false;
  for (const key of Object.keys(fMap)) {
    const colon = key.indexOf(':');
    if (colon < 0) { delete fMap[key]; fChanged = true; continue; }
    const place = key.slice(0, colon), target = key.slice(colon + 1);
    if (!target) { delete fMap[key]; fChanged = true; continue; }
    if ((place === 'reader' || place === 'library') && /^w-/.test(target) && !A.get(target)) {
      delete fMap[key]; fChanged = true;
    } else if (place === 'studio' && /^ms-/.test(target) && !A.get(target)) {
      delete fMap[key]; fChanged = true;
    } else if (place === 'human-memory' && /^h-/.test(target) && !A.get(target)) {
      delete fMap[key]; fChanged = true;
    }
  }
  if (fChanged) writeFailedMap(fMap, { immediate: true });
}
let pruningNotes = false;
async function pruneNoteDrafts() {
  if (pruningNotes) return;
  const before = readDraftMap();
  const noteKeys = Object.keys(before).filter(k => k.startsWith('human-memory:note:'));
  const folderKeys = Object.keys(before).filter(k => k.startsWith('human-memory:note-folder:'));
  if (!noteKeys.length && !folderKeys.length) return;
  pruningNotes = true;
  try {
    const trashRes = await api('GET', '/api/notes/trash');
    const trashItems = Array.isArray(trashRes?.items) ? trashRes.items : [];
    const trashedNotes = new Set(trashItems.filter(t => !t?.isDir && typeof t?.originalPath === 'string').map(t => t.originalPath));
    const trashedFolders = trashItems.filter(t => t?.isDir && typeof t?.originalPath === 'string').map(t => t.originalPath);
    if (!trashedNotes.size && !trashedFolders.length) return;
    const isTrashedNote = p => trashedNotes.has(p) || trashedFolders.some(f => p === f || p.startsWith(f + '/'));
    const isTrashedFolder = f => trashedFolders.some(tf => f === tf || f.startsWith(tf + '/'));
    const candidateNoteKeys = noteKeys.filter(k => isTrashedNote(k.slice('human-memory:note:'.length)));
    const candidateFolderKeys = folderKeys.filter(k => isTrashedFolder(k.slice('human-memory:note-folder:'.length)));
    if (!candidateNoteKeys.length && !candidateFolderKeys.length) return;
    let existingPaths = null;
    if (candidateNoteKeys.length) {
      const qs = candidateNoteKeys.map(k => 'path=' + encodeURIComponent(k.slice('human-memory:note:'.length))).join('&');
      const res = await api('GET', `/api/notes/list?${qs}`);
      if (Array.isArray(res?.notes)) existingPaths = new Set(res.notes.map(n => n.path));
    }
    let existingFolders = null;
    if (candidateFolderKeys.length) {
      const res = await api('GET', '/api/notes/tree?allFolders=1');
      if (Array.isArray(res?.allFolders)) existingFolders = new Set(res.allFolders);
    }
    const map = readDraftMap();
    let changed = false;
    if (existingPaths) {
      for (const k of candidateNoteKeys) {
        if (k in map && !existingPaths.has(k.slice('human-memory:note:'.length))) { delete map[k]; changed = true; }
      }
    }
    if (existingFolders) {
      for (const k of candidateFolderKeys) {
        if (k in map && !existingFolders.has(k.slice('human-memory:note-folder:'.length))) { delete map[k]; changed = true; }
      }
    }
    if (changed) writeDraftMap(map, { immediate: true });
    const fMap = readFailedMap();
    let fChanged = false;
    if (existingPaths) {
      for (const k of Object.keys(fMap)) {
        if (k.startsWith('human-memory:note:') && !existingPaths.has(k.slice('human-memory:note:'.length)) && isTrashedNote(k.slice('human-memory:note:'.length))) {
          delete fMap[k]; fChanged = true;
        }
      }
    }
    if (existingFolders) {
      for (const k of Object.keys(fMap)) {
        if (k.startsWith('human-memory:note-folder:') && !existingFolders.has(k.slice('human-memory:note-folder:'.length)) && isTrashedFolder(k.slice('human-memory:note-folder:'.length))) {
          delete fMap[k]; fChanged = true;
        }
      }
    }
    if (fChanged) writeFailedMap(fMap, { immediate: true });
  } catch {} finally {
    pruningNotes = false;
  }
}
on('archive:changed', pruneArchiveDrafts);
on('notes:changed', ({ words } = {}) => { if (words !== true) pruneNoteDrafts(); });

// ---------- which agents are yours ----------
export const NO_AGENT = 'No agent chosen.';
const findAgents = (force = false) => fetchAgents({ force });
/** Your taken agents that are installed and signed in on this computer. */
export const agentsHere = async () => readyAgents(knownAgentList() || (await findAgents()));

// ---------- what the question is about ----------
/** Words as they are written: without the soft hyphens and the spaces that hold, with which their lines are set. */
const written = s => String(s).replaceAll('\u00AD', '').replaceAll('\u00A0', ' ');
/** What a paragraph of the Reader shows, each letter at the place where it is counted in the book; else ''. */
const shownIn = el => (el?._text ? runs(el).list.reduce((s, { node, at }) => s.padEnd(at, '\n') + (el.dataset.shy === 'own' ? node.data.replaceAll('\u00A0', ' ') : written(node.data)), '') : '');
/** Finds `words` (already without soft hyphens) in `text` (at book offsets, which may hold native `\u00AD`),
 *  falling back to matching across `.fnref[data-x]` footnote marks in `el` when the quote includes them. */
function findSpanIn(el, text, words, from = 0) {
  if (!text || !words) return null;
  if (!text.includes('\u00AD')) {
    const start = text.startsWith(words, from) ? from : text.indexOf(words);
    if (start >= 0) return [start, start + words.length];
  } else {
    let clean = '', cleanFrom = 0;
    const map = [];
    for (let i = 0; i < text.length; i++) {
      if (text[i] === '\u00AD') continue;
      if (i < from) cleanFrom = map.length + 1;
      map.push(i);
      clean += text[i];
    }
    const cStart = clean.startsWith(words, cleanFrom) ? cleanFrom : clean.indexOf(words);
    if (cStart >= 0) return [map[cStart], map[cStart + words.length - 1] + 1];
  }
  if (!el?.querySelector?.('.fnref[data-x]')) return null;
  const bare = words.replace(/[\s\u00AD]+/g, '');
  if (!bare) return null;
  let said = '';
  const map = [];
  const walk = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
  while (walk.nextNode()) {
    const n = walk.currentNode, p = n.parentElement, fn = p?.closest('.fnref[data-x]');
    if (!fn && p?.closest('[data-x]')) continue;
    const fnAt = fn ? offsetAt(el, fn, 0) : -1;
    for (let i = 0; i < n.data.length; i++) {
      const ch = n.data[i];
      if (/[\s\u00AD]/.test(ch)) continue;
      said += ch;
      map.push(fn ? fnAt : offsetAt(el, n, i));
    }
  }
  let hit = said.indexOf(bare);
  while (hit >= 0 && from > 0 && map[hit] < from) hit = said.indexOf(bare, hit + 1);
  if (hit < 0) hit = said.indexOf(bare);
  if (hit < 0) return null;
  const start = map[hit], end = map[hit + bare.length - 1] + 1;
  return end > start ? [start, Math.min(text.length, end)] : null;
}
/** What a range holds of a paragraph, a table or a picture's name, as { words, from }: without the numbers and signs beside it. */
function chosenIn(range, b) {
  const { startContainer: a, startOffset, endContainer: z, endOffset } = range;
  if (b._text && !b.matches('.table')) {
    // Soft hyphens that are the book's own are counted, and left out only in what is said.
    const all = shownIn(b);
    const at = b.contains(a) ? offsetAt(b, a, startOffset) : 0, words = all.slice(at, b.contains(z) ? offsetAt(b, z, endOffset) : undefined);
    const first = words.search(/[^\s\u00AD]/);
    return { words: written(words).trim(), from: at + (first < 0 ? 0 : first) };
  }
  const piece = el => {
    const r = document.createRange();
    if (!range.intersectsNode(el)) return '';
    r.selectNodeContents(el);
    if (el.contains(a)) r.setStart(a, startOffset);
    if (el.contains(z)) r.setEnd(z, endOffset);
    return written(r).trim();
  };
  const rows = [...b.querySelectorAll('tr')].map(tr => [...tr.cells].map(piece).join('\t').trim());
  return { words: (rows.length ? [...b.querySelectorAll('caption')].map(piece).concat(rows) : [piece(b)]).filter(Boolean).join('\n'), from: 0 };
}
/** The words in el as a range. from: where in the paragraph, when they may stand there more than once. */
function rangeOf(el, words, from = 0) {
  words = written(words || '');
  const text = words && shownIn(el), found = text && findSpanIn(el, text, words, from);
  if (found) return spanOf(el, found[0], found[1]);
  const walk = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
  while (words && walk.nextNode()) {
    const n = walk.currentNode, at = written(n.data).indexOf(words);
    if (at < 0) continue;
    const place = k => { let i = 0; for (; i < n.length && (k > 0 || n.data[i] === '\u00AD'); i++) if (n.data[i] !== '\u00AD') k--; return i; };
    const r = document.createRange();
    r.setStart(n, place(at)); r.setEnd(n, place(at + words.length));
    return r;
  }
  return null;
}
/** The words in el and the paragraphs after it, as a range: they go on from one into the next. */
function rangeOver(col, el, words, from = 0) {
  const all = [...col.querySelectorAll('[data-block]')], bare = written(words).replace(/\s/g, ''), letters = [];
  let said = '', first = 0;
  for (let i = all.indexOf(el); i >= 0 && i < all.length && (all[i] === el || said.length < first + bare.length); i++) {
    for (const { 0: letter, index } of shownIn(all[i]).matchAll(/[^\s\u00AD]/g)) { said += letter; letters.push([all[i], index]); }
    if (all[i] === el) first = said.length;
  }
  // The same words may stand there more than once: first where they go on into the next paragraph at the same word.
  const cuts = [], starts = [];
  written(words).split(/\n\s*\n/).reduce((n, part) => (cuts.push(n), n + part.replace(/\s/g, '').length), 0);
  for (let i = bare ? said.indexOf(bare) : -1; i >= 0 && i < first; i = said.indexOf(bare, i + 1)) starts.push(i);
  const parted = starts.filter(i => cuts.every(n => !n || letters[i + n]?.[0] !== letters[i + n - 1][0])), those = parted.length ? parted : starts;
  const start = those.find(i => letters[i][1] >= from) ?? those[0];
  if (start === undefined) return null;
  const [a, at] = letters[start], [b, to] = letters[start + bare.length - 1], range = spanOf(a, at, at + 1), end = spanOf(b, to, to + 1);
  range.setEnd(end.endContainer, end.endOffset);
  return range;
}
/** Where pages are turned, a paragraph may have begun on the one before: a few of its words from the first on that stands on
    the open page, as { quote, from }. Null when it begins there. */
function phraseHere(el, col) {
  const text = shownIn(el), words = [...text.matchAll(/\S+/g)], page = col.getBoundingClientRect(), back = getComputedStyle(col).direction === 'rtl';
  const before = w => {
    const r = headOf(spanOf(el, w.index, w.index + w[0].length));
    return r.height > 0 && (back ? r.left >= page.right - 1 : r.right <= page.left + 1);
  };
  if (!words.length || !before(words[0])) return null;
  let low = 0, high = words.length;
  while (low < high) {
    const mid = (low + high) >> 1;
    if (before(words[mid])) low = mid + 1;
    else high = mid;
  }
  if (low === words.length) return null;
  // To the end of the sentence, or twelve words; and some more where the same words stand before them in the paragraph.
  const from = words[low].index, cleanAll = written(text), cleanFrom = written(text.slice(0, from)).length;
  const few = /^(?:\S+\s+){3,11}?\S*[.;:!?][”’"']?(?=\s|$)|^(?:\S+\s+){0,11}\S+/.exec(text.slice(from))[0].replace(/,$/, '');
  const cleanFew = written(few);
  const more = words.slice(low, low + 30).map(w => written(text.slice(from, w.index + w[0].length))).find(s => s.length >= cleanFew.length && cleanAll.indexOf(s) === cleanFrom);
  return { quote: more || cleanFew, from };
}
/** The first phrase of a paragraph, to anchor a question to when nothing is selected. */
function openingPhrase(el) {
  const said = el.cloneNode(true);
  said.querySelectorAll('.pn, [data-x]').forEach(n => n.remove());
  const text = written(said.textContent), stop = text.search(/[.;:!?—–()]/);
  const words = (stop < 0 ? text : text.slice(0, stop + (/[.!?]/.test(text[stop]) ? 1 : 0))).trim().split(/\s+/);
  return (words.length > 16 ? words.slice(0, 12) : words).join(' ').replace(/^[,\s]+|[,\s]+$/g, '');
}
/** The block a conversation stands beside. An editor has none, and says itself which of its lines it is. */
const blockOf = (P, id, anchor) => blockIn(P.col, id) || (P.lineOf ? P.lineOf(anchor) : null);
/** Its words there, to be marked. Nothing is put into an editor's text. */
const wordsIn = (P, block, { quote, from }) => (block && !P.lineOf ? rangeOf(block, quote, from) || rangeOver(P.col, block, quote || '', from) : null);
const openTextId = blockId => state.route.arg || lastText(state.route.surface) || (blockId ? blockId.split(/[:#]/)[0] : null);

/** Where there is no page to stand beside: the thing you chose there, or the one in the address. Of an entry in the
    Daybook also the words you chose in it, since a day can have several. */
function thing() {
  const s = getSelection(), at = s && !s.isCollapsed ? s.getRangeAt(0).startContainer : null, box = document.activeElement;
  const typed = box?.matches?.('.db-day textarea') ? box.value.slice(box.selectionStart, box.selectionEnd).trim() : '';
  const row = (typed ? box : at?.nodeType === 1 ? at : at?.parentElement)?.closest('.db-day[data-id]'), words = row ? typed || written(s.toString()).trim() : '';
  const entry = !state.about && words && (row.contains(s.anchorNode) && row.contains(s.focusNode) || typed) && A.get(row.dataset.id) ? { ref: row.dataset.id } : null;
  const chosen = entry || state.about || state.place?.about?.() || (state.route.arg && A.get(state.route.arg) ? { ref: state.route.arg } : null);
  return chosen ? { ref: chosen.ref || null, refs: chosen.refs || null, places: chosen.places || null, title: chosen.title || (chosen.ref && A.label(chosen.ref)) || '', of: chosen, ...(entry && { quote: words }) } : {};
}

/** Read on from chapter to chapter, several stand on the page at once: the one these words are in. */
const pageAt = node => (node && state.place && state.place.pageAt && state.place.pageAt(node.nodeType === 1 ? node : node.parentElement)) || null;

/** The passage a question is about: { P, range, quote, from, block, blockId, textId, place }. P is null where
    there is no margin to answer in; from says where in its paragraph the quote begins. */
function passage() {
  const place = state.route.surface, s = getSelection(), range = s.isCollapsed ? null : s.getRangeAt(0), P = (range && (pageAt(range.startContainer) || pageAt(s.anchorNode))) || marginPage();
  if (!P) return { P: null, range: null, quote: '', block: null, blockId: null, textId: null, place, ...thing() };
  const about = (block, quote, range, textId) => {
    const el = block.closest('[data-block]'), blockId = el ? el.dataset.block : null;
    return { P, range, quote, block: el || block, blockId, textId: textId || P.id || openTextId(blockId), place };
  };
  if (range && (P.col.contains(range.startContainer) || P.col.contains(s.anchorNode))) {
    const from = range.startContainer;
    const el = from.nodeType === 1 ? from : from.parentElement;
    const number = el.closest('[data-block]')?.querySelector('.pn'), counted = number && getComputedStyle(number).userSelect !== 'none' && range.intersectsNode(number); // the paragraph's number is not its words, where it can be selected with them
    // From one paragraph of a book into the next, also into the next chapter: what each of them says.
    const root = range.commonAncestorContainer, one = el.closest('[data-block]');
    const all = one?.contains(root) ? [one] : root.nodeType === 1 ? [...root.querySelectorAll('[data-block]')].filter(b => range.intersectsNode(b)) : [];
    const over = all.some(b => b._text) ? all.map(b => ({ b, ...chosenIn(range, b) })).filter(x => x.words) : [];
    if (over.length) return { ...about(over[0].b, over.map(x => x.words).join('\n\n'), range), chosen: true, from: over[0].from, blockRefs: over.map(x => x.b.dataset.block) };
    const quote = written(counted ? s.toString().replace(number.textContent, '') : s.toString()).trim();
    if (quote && !el.closest('textarea, input')) {
      const it = about(el, quote, range), text = shownIn(it.block), at = text ? text.indexOf(quote, offsetAt(it.block, from, range.startOffset)) : -1;
      return { ...it, chosen: true, ...(it.blockId && one?.contains(root) && { blockRefs: [it.blockId] }), ...(at >= 0 ? { from: at } : {}) };
    }
  }
  // An editor says itself what is selected in it: { el, quote, block, textId }. near: nothing is, and it is the sentence you are in.
  const sel = P.getEditorSelection && P.getEditorSelection();
  if (sel) {
    const el = (sel.el && sel.el.isConnected && sel.el) || blockIn(P.col, sel.block) || P.col.querySelector('.live-editor, [data-block], .text-head') || P.col;
    return { ...about(el, String(sel.quote || '').trim(), null, sel.textId), blockId: sel.block || null, nth: sel.nth, chosen: !sel.near && !!String(sel.quote || '').trim() };
  }
  // Nothing selected: the paragraph at the top of the window, on the pages that are open. One that an agent folded to a line
  // has no words to see: it is asked about only if nothing else is in sight.
  const scroller = P.col.closest('.scroller'), box = (scroller || document.documentElement).getBoundingClientRect(), top = scroller ? box.top : 60, side = P.col.getBoundingClientRect();
  const inSight = b => [...b.getClientRects()].some(r => (r.bottom > top + 64 || r.top >= top) && r.top < (scroller ? box.bottom : innerHeight) - 24 && r.right > side.left + 1 && r.left < side.right - 1);
  const blocks = [...P.col.querySelectorAll('[data-block]')], says = b => b.textContent.trim().length, long = blocks.filter(b => says(b) > 20);
  const pool = long.length ? long : blocks, seen = blocks.filter(inSight), open = seen.filter(b => !b.matches('.shut') && says(b));
  // Of one that is cut off at the top, with less than half of it in sight, the next one is meant if you see more of that.
  const shows = b => [...b.getClientRects()].reduce((n, r) => n + (r.right > side.left + 1 && r.left < side.right - 1 ? Math.max(0, Math.min(r.bottom, scroller ? box.bottom : innerHeight) - Math.max(r.top, top)) : 0), 0), whole = b => [...b.getClientRects()].reduce((n, r) => n + r.height, 0);
  const [first, next] = open.filter(b => says(b) > 20), el = (next && shows(first) < whole(first) / 2 && shows(next) > shows(first) ? next : first) || open[0] || seen.find(b => pool.includes(b)) || pool.find(b => b.getBoundingClientRect().bottom > top + 64) || pool[0];
  if (!el) return about(P.col.querySelector('.text-head') || P.col, '', null);
  const { quote, from } = phraseHere(el, P.col) || { quote: openingPhrase(el) };
  return { ...about(el, quote, rangeOf(el, quote, from)), blockRefs: [el.dataset.block], from };
}

/** Marks the words a card is about, so the eye finds them. In the Reader they may run on through italics, a dash or a second
    paragraph: every piece is marked, and the first stands for them all. Null where nothing can be marked. */
function markWords(range, agent) {
  if (!range) return null;
  const mark = r => { const m = h('span', { class: 'asked', 'data-agent': agent }); r.surroundContents(m); return m; };
  try { return mark(range); } catch (e) { /* they go through more than one element */ }
  const walk = document.createTreeWalker(range.commonAncestorContainer, NodeFilter.SHOW_TEXT), pieces = [];
  while (walk.nextNode()) {
    const n = walk.currentNode, el = n.parentElement;
    if (!range.intersectsNode(n) || !el.closest('[data-block]')?._text || el.closest('[data-x], .pn')) continue;
    const r = document.createRange();
    r.setStart(n, n === range.startContainer ? range.startOffset : 0);
    r.setEnd(n, n === range.endContainer ? range.endOffset : n.length);
    if (r.toString().trim()) pieces.push(r);
  }
  const [first = null, ...rest] = pieces.map(mark);
  return first && Object.assign(first, { rest });
}
function unmark(mark) {
  for (const m of mark ? [mark, ...(mark.rest || [])] : []) {
    const parent = m.parentNode;
    if (!parent) continue;
    m.replaceWith(...m.childNodes);
    parent.normalize();
  }
  return null;
}

// ---------- where it stands ----------
const NARROW_MARGIN_PX = 200;
/** Where the margin is narrow (facing pages / turned spreads, or under ~200 px), Ask stands in the shared leaf at the words. */
const isNarrowMargin = P => {
  if (!P || !P.left) return false;
  if (P.page?.classList.contains('turned') || P.page?.classList.contains('narrow') || P.col?.closest?.('.reading-host.turning')) return true;
  const w = P.left.getBoundingClientRect().width;
  return w < NARROW_MARGIN_PX;
};
const piecesOf = (o, target) => [target, ...(o.mark?.rest || [])].flatMap(m => [...m.getClientRects()]).filter(r => r.width > 0 && r.height > 0);
/** Pages that are turned stand side by side: the ones before and after the open ones lie beyond the edges of the column. */
const inSight = (rects, P) => { const col = P.col.getBoundingClientRect(); return rects.filter(r => { const x = (r.left + r.right) / 2; return x > col.left && x < col.right; }); };
const boundsOf = rects => {
  const left = Math.min(...rects.map(r => r.left));
  const top = Math.min(...rects.map(r => r.top));
  const right = Math.max(...rects.map(r => r.right));
  const bottom = Math.max(...rects.map(r => r.bottom));
  return { left, top, right, bottom, width: right - left, height: bottom - top };
};
/** Bounding rect of the chosen words (or block) for anchoring a leaf. */
function anchorRectOf(o) {
  const target = o.mark || o.about?.block;
  if (!target || !target.isConnected) return null;
  // The words can stand in several pieces: the lines of a stanza, or on both sides of a word in italics.
  let rects = piecesOf(o, target);
  if (!rects.length) return target.getBoundingClientRect();
  let otherPage = null;
  const host = o.about?.P?.col?.closest('.reading-host.turning')?.getBoundingClientRect();
  if (host) { // of words that run over to another page, those on the page where they begin, of the two that are open
    const half = host.left + host.width / 2, left = r => (r.left + r.right) / 2 < half, seen = inSight(rects, o.about.P);
    if (seen.length) {
      const startLeft = left(seen[0]);
      const rest = seen.filter(r => left(r) !== startLeft);
      rects = seen.filter(r => left(r) === startLeft);
      if (rest.length) otherPage = boundsOf(rest);
    }
  }
  const rect = boundsOf(rects);
  if (otherPage) rect.otherPage = otherPage;
  return rect;
}
/** You have gone on: what it is about stands on neither of the open pages, or not on the page at all any more. */
function goneFrom(o) {
  const target = o.mark || o.about?.block, P = o.about?.P;
  if (!target || !P?.col) return false;
  return !target.isConnected || Boolean(P.col.closest('.reading-host.turning')) && !inSight(piecesOf(o, target), P).length;
}
/** Page column bounds so a leaf in facing pages stays on the page the chosen words stand on. */
function pageBoundsOf(P, about, rect) {
  if (!P || !P.col) return null;
  const colRect = P.col.getBoundingClientRect();
  const host = P.col.closest('.reading-host.turning');
  if (host) {
    const hRect = host.getBoundingClientRect();
    const footEl = host.querySelector('.read-foot');
    const footRect = footEl && !footEl.hidden ? footEl.getBoundingClientRect() : null;
    const footBottom = footRect && footRect.height > 0 ? footRect.top - 8 : hRect.bottom - 12;
    const isSpread = Boolean(P.page?.classList.contains('spread'));
    if (!isSpread) {
      return {
        left: hRect.left + 12,
        right: hRect.right - 12,
        top: hRect.top + 8,
        bottom: Math.min(hRect.bottom - 12, footBottom),
      };
    }
    const mid = hRect.left + hRect.width / 2;
    const cx = rect ? (rect.left + rect.right) / 2 : (colRect.left + colRect.width / 2);
    const onLeft = cx < mid;
    return {
      left: onLeft ? hRect.left + 12 : mid + 12,
      right: onLeft ? mid - 12 : hRect.right - 12,
      top: hRect.top + 8,
      bottom: Math.min(hRect.bottom - 12, footBottom),
    };
  }
  const readerHost = P.col.closest('.reading-host');
  const footEl = readerHost?.querySelector('.read-foot');
  const footRect = footEl && !footEl.hidden && !document.body.classList.contains('book-away') ? footEl.getBoundingClientRect() : null;
  const footBottom = footRect && footRect.height > 0 ? footRect.top - 8 : innerHeight - 48;
  const scrollerEl = readerHost?.querySelector(':scope > .page-run');
  const sRect = scrollerEl?.getBoundingClientRect();
  return {
    left: Math.max(12, colRect.left - 24),
    right: Math.min(innerWidth - 12, colRect.right + 24),
    top: Math.max(12, sRect ? sRect.top + 8 : 12, colRect.top),
    bottom: Math.min(footBottom, sRect ? sRect.bottom - 8 : innerHeight - 48, colRect.bottom),
  };
}

/** Visible text rectangles on the open Reader spread/page so unchosen Ask avoids covering words being read. */
function visibleReadingRects(P) {
  if (!P?.col) return [];
  const col = P.col.getBoundingClientRect();
  const left = Math.max(0, col.left), right = Math.min(innerWidth, col.right);
  const top = Math.max(0, col.top), bottom = Math.min(innerHeight, col.bottom);
  const out = [];
  for (const el of P.col.querySelectorAll('[data-block], .text-head')) {
    if (el.matches('.shut')) continue;
    for (const r of el.getClientRects()) {
      if (r.width > 4 && r.height > 4 && r.right > left + 1 && r.left < right - 1 && r.bottom > top + 1 && r.top < bottom - 1) {
        const l = Math.max(left, r.left), ri = Math.min(right, r.right);
        const t = Math.max(top, r.top), b = Math.min(bottom, r.bottom);
        if (ri - l > 4 && b - t > 4) out.push({ left: l, right: ri, top: t, bottom: b, width: ri - l, height: b - t });
      }
    }
  }
  return out;
}

/** In the left margin beside its words, in the shared leaf when the margin is narrow, or at the right edge when there is no margin. */
function stand(o) {
  finishLeaving();
  const { P, block } = o.about;
  if (!o.view.el.hasAttribute('role')) o.view.el.setAttribute('role', 'dialog');
  if (o.dockOverlay) { o.dockOverlay.destroy(); o.dockOverlay = null; }
  if (o.marginOverlay) { o.marginOverlay.destroy(); o.marginOverlay = null; }
  if (o.watchWide) { o.watchWide.disconnect(); o.watchWide = null; }
  if (o.at && o.at.dock) o.at.dock.remove(); // it is made new each time
  if (o.leaf) { o.leaf.destroy(); o.leaf = null; }
  if (block?.matches('.shut')) P.unshut?.(block.dataset.block); // an agent had folded it: what you ask about is there to read
  if (P && o.about.place === 'reader' && isNarrowMargin(P)) {
    const item = (o.at && o.at.P === P && o.at.item) || P.items.left.find(i => o.id && i.summons === o.id) || {};
    const keepSign = Boolean(P.page?.classList.contains('full-book') && P.page?.classList.contains('narrow') && item.el && item.el !== o.view.el && item.el.matches?.('.gloss'));
    if (keepSign) {
      item.el.classList.add('is-sign-open');
      item.el.querySelector('.gloss-toggle')?.setAttribute('aria-expanded', 'true');
    } else if (item.el && item.el !== o.view.el) {
      item.el.remove();
    }
    const signEl = keepSign ? item.el : null;
    o.at = { P, item, dock: null, leaf: true, signEl };
    o.leaf = openLeaf({
      anchor: () => anchorRectOf(o),
      bounds: () => pageBoundsOf(P, o.about, anchorRectOf(o)),
      avoidReading: !o.about.chosen ? () => visibleReadingRects(P) : null,
      preferMargin: true,
      preferFacing: true,
      marginRects: () => visibleReadingRects(P),
      fullHeight: true,
      scrollSelector: '.dl-said',
      snapLines: true,
      label: 'Ask',
      className: 'dl-leaf',
      agent: o.view.agent || lastOf(o)?.by || null,
      head: h('span', { class: 'dl-leaf-title' }, 'Ask'),
      body: o.view.el,
      width: 380,
      focus: false,
      from: o.from,
      ignoreOutside: t => Boolean(t.closest?.('.dl-slip, .sl-menu, .menu-list, .mdl-list, .who-menu, .dl-selbar, .word-leaf') || (signEl && signEl.contains(t))),
      onKey(e) {
        if (e.key === 'Escape') {
          if (document.querySelector('.word-leaf:not([hidden])')) return true;
          if (closeModelPicker(true)) { e.preventDefault(); e.stopPropagation(); return true; }
        }
        return false;
      },
      onClose({ outside, leaving, from } = {}) {
        if (open === o) {
          o.leaf = null;
          if (outside || leaving) o.from = null;
          closeAsk();
          if (!outside && !leaving) {
            const back = (o.own && o.at?.item?.el?.querySelector?.('.gloss-toggle')) || from;
            if (back?.isConnected) back.focus({ preventScroll: true });
          }
        }
      },
    });
    o.leaf.el.classList.toggle('is-bare', o.view.el.classList.contains('is-bare'));
    o.leaf.el.classList.toggle('has-said', o.view.el.classList.contains('has-said'));
    if (!P.page?.classList.contains('turned') && !P.col?.closest?.('.reading-host.turning')) {
      const watchWide = new ResizeObserver(() => {
        if (open !== o || !o.leaf || o.out || !P.col.isConnected) { watchWide.disconnect(); return; }
        if (!isNarrowMargin(P)) {
          watchWide.disconnect();
          o.watchWide = null;
          const words = o.view.words, writing = o.view.el.contains(document.activeElement);
          stand(o);
          draw(o);
          if (writing) o.view.focus(words);
        }
      });
      watchWide.observe(P.left);
      o.watchWide = watchWide;
    }
    return;
  }
  if (P) {
    // The conversation may already stand there as a gloss: it opens where it is.
    const item = (o.at && o.at.P === P && o.at.item) || P.items.left.find(i => o.id && i.summons === o.id) || {};
    if (item.el) item.el.remove();
    if (!P.items.left.includes(item)) P.items.left.push(item);
    const anchorEl = o.mark || block;
    const rise = o.about.place === 'reader' ? (top) => {
      const box = pageBoundsOf(P, o.about);
      if (!box || !anchorEl?.isConnected) return top;
      const full = anchorEl.getBoundingClientRect();
      if (full.bottom <= box.top || full.top >= box.bottom) return top;
      let minTop = box.top;
      const corner = document.getElementById('rail-corner');
      if (corner && !corner.hidden) {
        const cs = getComputedStyle(corner);
        if (cs.display !== 'none' && cs.visibility !== 'hidden') {
          const cr = corner.getBoundingClientRect();
          const lr = P.left.getBoundingClientRect();
          if (cr.width > 0 && cr.height > 0 && lr.left < cr.right + 8 && lr.right > cr.left - 8) {
            minTop = Math.max(minTop, Math.ceil(cr.bottom) + 8);
          }
        }
      }
      const avail = Math.max(160, Math.floor(box.bottom - minTop - 12));
      const hNow = Math.min(Math.max(o.view.el.getBoundingClientRect().height || 0, 140), avail);
      return Math.max(minTop, Math.min(top, Math.max(minTop, box.bottom - hNow - 8)));
    } : undefined;
    Object.assign(item, { el: o.view.el, anchor: anchorEl, block: o.about.blockId, agent: o.view.agent, open: true, rise }); // you opened it: it is not folded away when the margin is full
    calm(o.view.el, { from: 'down', pace: 'quick' });
    P.left.append(item.el);
    o.at = { P, item, dock: null };
    o.marginOverlay = registerOverlay({
      el: o.view.el,
      group: 'ask',
      lies: false, // it stands in the margin, beside the page
      dismissOutside: true,
      swallowPress: false,
      trigger: document.getElementById('ask'),
      ignoreOutside: t => Boolean(
        t.closest?.('.dl-slip, .sl-menu, .menu-list, .mdl-list, .who-menu, .word-leaf, #finder, #hand, .selbar')
        || (o.about.place === 'studio' && t.closest?.('.cm-editor, .cm-content'))
      ),
      handleFocus: false,
      isOpen: () => open === o && !o.out && Boolean(o.view.el.isConnected),
      onClose({ reason, event }) {
        if (open === o && !o.out) {
          closeAsk({ soft: true, keepFocus: reason === 'outside-control' || pressClosed(event) });
        }
      },
    });
    o.marginOverlay.open();
  } else {
    removeComingDock();
    const dock = calm(h('div', { class: 'dl-dock' }, o.view.el), { from: 'down' });
    document.getElementById('main').append(dock);
    document.body.classList.add('asking');
    o.at = { P: null, item: null, dock };
    o.dockOverlay = registerOverlay({
      el: dock,
      group: 'ask',
      dismissOutside: true,
      trigger: document.getElementById('ask'),
      ignoreOutside: t => Boolean(
        t.closest?.('.dl-slip, .sl-menu, .menu-list, .mdl-list, .who-menu')
        || (o.about.place === 'human-memory' && t.closest?.('.nt-leaf, textarea.ns-title, .ns-body, .md-edit'))
      ),
      handleFocus: false,
      isOpen: () => open === o && !o.out && Boolean(o.at?.dock?.isConnected),
      onClose({ reason }) {
        if (open === o && !o.out) {
          closeAsk({ soft: true, keepFocus: reason === 'outside-control' });
        }
      },
    });
    o.dockOverlay.open();
  }
  settleCard(o.at);
}
/** The page follows a dialogue that grows below the window, as far as its first line stays in sight. In the Reader
 *  the book's text never moves when Ask opens, grows, or closes: `rise` and internal scrolling keep Ask in sight. */
function keepInView(o) {
  const el = o.view.el, scroller = o.at && o.at.P && el.contains(document.activeElement) && el.closest('.scroller, .cm-scroller');
  if (!scroller) return;
  const s = scroller.getBoundingClientRect(), r = el.getBoundingClientRect();
  const by = Math.min(r.bottom + 24 - s.bottom, r.top - s.top - 24);
  if (by > 1 || r.bottom < s.top + 24) scroller.scrollBy({ top: by, behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' });
}
/** What you asked and nobody took is not said as if it had been: its words are yours again, to be sent. */
function takeBack(o) {
  if (o.run) return '';
  const words = o.turns.filter(t => t.unsent && t.by === 'you').map(t => t.text).join('\n');
  o.turns = o.turns.filter(t => !t.unsent);
  return words;
}
const keepWords = o => unsaidFor(o.about, takeBack(o));
/** The words of a question that got no answer, once. */
function yoursAgain(o) {
  const back = takeBack(o), refused = o.refusedDraft;
  o.refusedDraft = '';
  return holds(back, refused) ? back : joinDraft(back, refused);
}
/** The server's turns, and among them, where you asked them, your questions that nobody took: they can still be tried again. */
function amongRefused(o, turns) {
  const all = [...turns];
  let after = 0;
  for (const { asked, answers } of exchanges(o.turns).reverse()) {
    const mine = [asked, ...answers].filter(Boolean);
    if (asked?.unsent) all.splice(Math.max(0, all.length - after), 0, ...mine);
    after += mine.length;
  }
  return all;
}
/** Takes it off the page. What was answered stays in the margin, in a few words. */
function leave(o, { soft = false } = {}) {
  if (!o._savingDraft) keepWords(o);
  o._savingDraft = false;
  if (o.dockOverlay) { o.dockOverlay.destroy(); o.dockOverlay = null; }
  if (o.marginOverlay) { o.marginOverlay.destroy(); o.marginOverlay = null; }
  if (o.watchWide) { o.watchWide.disconnect(); o.watchWide = null; }
  if (o.leaf) {
    const leaf = o.leaf;
    o.leaf = null;
    finishLeaving();
    if (soft) {
      leaf.close({ reason: 'api' });
      leavingAsk = { finish: () => leaf.destroy() };
    } else {
      leaf.destroy();
    }
  }
  if (o.out) { o.out.remove(); o.out = null; syncDlOut(); }
  o.out = null;
  if (!open) document.body.classList.remove('asking');
  const stays = (!!o.id || !!o.run) && !o.removed, { P, item, signEl } = o.at; // the archive has it, also when no word of an answer has come yet, or ever came
  if (signEl) {
    if (o.removed) {
      const idx = P?.items?.left?.indexOf(item) ?? -1;
      if (idx >= 0) P.items.left.splice(idx, 1);
      signEl.remove();
    } else {
      signEl.classList.remove('is-sign-open');
      signEl.querySelector('.gloss-toggle')?.setAttribute('aria-expanded', 'false');
    }
  }
  if (!stays) {
    o.mark = unmark(o.mark);
    if (o.removed && P && item) {
      const idx = P.items.left.indexOf(item);
      if (idx >= 0) P.items.left.splice(idx, 1);
      if (item.el && item.el !== o.view.el) item.el.remove();
    }
  }
  if (stays && P && P.col.isConnected) {
    // Another open card is already showing this conversation (e.g. reopened before a slow Stop returned).
    if (o.id && open && open !== o && open.id === o.id) {
      o.mark = unmark(o.mark);
      settleCard(o.at);
      syncComingDock();
      return;
    }
    // A refresh while Stop was in flight may already have drawn this conversation in the margin.
    const existing = o.id ? P.items.left.find(i => i !== item && i.summons === o.id) : null;
    if (existing) {
      if (item && item !== existing) {
        const idx = P.items.left.indexOf(item);
        if (idx >= 0) P.items.left.splice(idx, 1);
        if (item.el && item.el !== o.view.el) item.el.remove();
      }
      o.at.item = existing;
    }
    const target = o.at.item;
    if (o.id) {
      for (let i = P.items.left.length - 1; i >= 0; i--) {
        const other = P.items.left[i];
        if (other !== target && other.summons === o.id) {
          P.items.left.splice(i, 1);
          if (other.el && other.el !== o.view.el) other.el.remove();
        }
      }
    }
    o.mark ||= (target?.anchor?.matches?.('mark.hl') ? target.anchor : markWords(wordsIn(P, o.about.block, o.about), o.view.agent)); // closed before its first word came, it had given them back
    if (!P.items.left.includes(target)) P.items.left.push(target);
    target.rise = undefined;
    target.summons = o.id;
    target.answering = () => !!o.run; // what the archive has of it is behind until then
    target.whole = () => (o.id ? wholeGloss(o.id) : undefined);
    target.el?.remove();
    target.anchor = o.mark || o.about.block;
    target.block = o.about.blockId;
    target.start = o.about.from;
    target.el = glossOf(
      { id: o.id, agent: o.view.agent || lastOf(o)?.by, turns: o.turns, crux: o.crux, anchor: { ...anchorOf(o.about), chosen: o.about.chosen } },
      el => (o.id ? openThread({ id: o.id, turns: o.turns, crux: o.crux, anchor: { ...anchorOf(o.about), chosen: o.about.chosen } }, el) : reopenComing(o)),
    );
    P.left.append(target.el);
    unfolds(o.at);
  } else if (!o.at.leaf) {
    finishLeaving();
    if (soft && o.at.dock?.isConnected && !o.run) {
      const dock = o.at.dock;
      o.at.dock = null;
      o.view.el.removeAttribute('role');
      dock.inert = true;
      dock.setAttribute('aria-hidden', 'true');
      if (dock.contains(document.activeElement)) document.activeElement.blur();
      let handle = null;
      let done = false;
      handle = leaveAndRemove(dock, () => {
        done = true;
        if (handle && leavingAsk === handle) leavingAsk = null;
      });
      if (!done) leavingAsk = handle;
    } else {
      if (soft && o.at.P && o.view.el.isConnected) leavingAsk = leaveGhost(o.view.el);
      takeCardAway(o.at);
    }
  }
  settleCard(o.at);
  syncComingDock();
}

export const askOpen = () => !!open || !!redrawing || arrangeOpen() || Boolean(quick?.quickAskOpen());

let quick = null; // the quick question: its module comes with the first one
const closeQuickAsk = () => quick?.closeQuickAsk();
/** Closes the open dialogue. An answer that is still coming goes on coming. */
export function closeAsk({ soft = false, keepFocus = false } = {}) {
  closeArrange();
  closeQuickAsk();
  closeModelPicker(false);
  if (redrawing) {
    const p = redrawing;
    redrawing = null;
    p.closed = true;
    p.letGo();
  }
  if (!open) return;
  const o = open; open = null;
  const refused = yoursAgain(o);
  const typed = o.view.words.trim();
  const keepTyped = typed && !(o.slip && o.view.words === exchanges(o.turns).at(-1)?.asked?.text) ? typed : '';
  o._savingDraft = true;
  saveBoxDraft(o, keepTyped, refused, { immediate: true });
  const here = o.view.el.contains(document.activeElement);
  leave(o, { soft });
  if (!here || keepFocus) return;
  const fromEl = o.from && !o.from.checkVisibility?.() && o.from.closest?.('.gloss.folded')?.checkVisibility?.()
    ? o.from.closest('.gloss.folded')
    : o.from;
  const backTo = o.own && o.at.item?.el?.isConnected
    ? (o.at.item.el.classList.contains('folded')
        ? o.at.item.el
        : [...o.at.item.el.querySelectorAll('.gloss-toggle, button, a')].find(x => x.checkVisibility?.()) || o.at.item.el)
    : fromEl;
  giveBack(backTo);
}
/** Closes a docked Ask box softly when the user presses beside it inside an embedded frame (such as Graph). */
export function closeAskOnOutside() {
  if (!open || open.out || !open.at?.dock?.isConnected) return false;
  closeAsk({ soft: true });
  return true;
}
/** Closes it when what stands in its line has been sent some other way. */
const closeSent = o => {
  o.view.words = '';
  if (!o.skipDraft && o.hadDraft) {
    setDraft(draftSlotOf(o.about), o.extra || '', { immediate: true });
    o.hadDraft = Boolean(o.extra);
  }
  closeAsk();
};
/** Esc, wherever the keyboard is: opened out it goes back beside what it is about, else it closes. */
export function backOutOfAsk() {
  if (open?.out) return open.back();
  if (redrawing) {
    if (redrawing.wasOut) { redrawing.wasOut = false; return; }
    const p = redrawing;
    redrawing = null;
    p.closed = true;
    p.letGo();
    return;
  }
  return closeAsk({ soft: true });
}
let drawing = 0; // which drawing of a place this is
/** A place is about to be drawn. If it is the same page again, the dialogue goes back where it was.
    stays: it drew itself again where it stands, and the dialogue in its margin with it. */
export function askOnRedraw(stays) {
  arrangeOnRedraw();
  if (stays) return;
  if (quickAbout && quickAt !== whereOf(quickAbout)) closeQuickAsk();
  const mine = ++drawing;
  if (left.length) requestAnimationFrame(openLeft);
  if (!open) { removeComingDock(); queueMicrotask(syncComingDock); return; }
  if (open.at?.dock && !open.out && open.hash === whereOf(open.about)) return; // it stands beside the place: only that is drawn again (shell.js)
  const o = open, words = o.view.words, writing = o.view.el.contains(document.activeElement), wasOut = Boolean(o.out);
  open = null;
  document.body.classList.remove('asking');
  // A Reader keeps its page and only moves it: what is let go of has to be taken off it.
  const letGo = () => {
    if (redrawing?.mine === mine) redrawing = null;
    const refused = yoursAgain(o);
    o._savingDraft = true;
    saveBoxDraft(o, words.trim(), refused, { immediate: true });
    leave(o);
  };
  if (o.hash !== whereOf(o.about)) { letGo(); return; }
  if (o.out) { o.out.remove(); o.out = null; syncDlOut(); }
  o.out = null;
  o.mark = unmark(o.mark);
  if (o.at.item && o.id) o.at.item.summons = o.id;
  const pending = redrawing = { o, mine, wasOut, words, writing, closed: false, letGo };
  requestAnimationFrame(() => {
    if (redrawing === pending) redrawing = null;
    if (open || mine !== drawing || pending.closed) { letGo(); return; }
    const P = (o.about.P && state.place.pageOf && state.place.pageOf(o.about.textId)) || marginPage(), block = P && blockOf(P, o.about.blockId, o.about);
    if (o.about.P && !block) { letGo(); return; }
    Object.assign(o.about, { P: o.about.P && P, block });
    o.mark = markWords(P && wordsIn(P, block, o.about), o.view.agent);
    open = o;
    stand(o);
    draw(o);
    if (pending.wasOut) openOut(o, true);
    else if (writing) o.view.focus(words);
  });
}

// ---------- the question ----------
/** The page a dialogue belongs to. Without a margin it belongs to the place, whatever you choose there next. */
const whereOf = about => state.route.surface + (about.P || about.ref?.startsWith('note:') ? '/' + (state.route.arg || '') : '');
// A Reader writes its own address as you read on: the page is the same one, and the dialogue still belongs to it.
on('address', () => {
  if (open) {
    open.hash = whereOf(open.about);
    if (!open.out && open.leaf && goneFrom(open)) closeAsk({ soft: true });
  }
  if (quickAbout) { quickAt = whereOf(quickAbout); goesOn(); }
  syncComingDock();
});
/** Turning to another spread closes an open Ask leaf whose words are no longer on the open pages;
 *  an answer still streaming keeps going in the background and notifies you when it arrives. */
export function askOnTurn() {
  goesOn();
  if (!open || open.out || !open.leaf) return;
  if (goneFrom(open)) closeAsk({ soft: true });
  else open.leaf.place({ refit: true });
}
/** You turn the page: a quick question stays with its words, where they go on, and closes when they are gone. */
function goesOn(e) {
  if (!quickHeld || e?.target?.closest?.('.qk-leaf')) return; // the answer itself is scrolled
  if (goneFrom(quickHeld)) closeQuickAsk();
  else if (quickHeld.about.P?.col.closest('.reading-host.turning')) quickHeld.leaf?.place({ refit: true });
}
// A note you ask about takes another name: the question is about it as it was, and is asked by that name.
on('notes:renamed', ({ by }) => {
  const now = ref => { const to = /^note:/.test(ref || '') && by(ref.slice(5)); return to ? 'note:' + to : ref; };
  for (const o of new Set([...coming, ...(open ? [open] : [])])) {
    const { about } = o, ref = now(about.ref), refs = Array.isArray(about.refs) ? about.refs.map(now) : about.refs;
    for (const t of o.turns) if (t.shut) t.shut = now(t.shut);
    const refsChanged = Array.isArray(refs) && refs.some((r, i) => r !== about.refs[i]);
    if (ref === about.ref && !refsChanged) continue;
    Object.assign(about, { ...(ref !== about.ref ? { ref, title: shutName(ref) } : {}), ...(refsChanged ? { refs } : {}) });
    if (o === open) draw(o);
  }
  syncComingDock();
  const map = readDraftMap();
  let moved = false;
  for (const key of Object.keys(map)) {
    const prefix = key.startsWith('human-memory:note:') ? 'human-memory:note:'
      : key.startsWith('human-memory:note-folder:') ? 'human-memory:note-folder:' : '';
    if (!prefix) continue;
    const to = by(key.slice(prefix.length));
    if (!to) continue;
    const nextKey = prefix + to;
    if (nextKey !== key) {
      map[nextKey] = map[key];
      delete map[key];
      moved = true;
    }
  }
  if (moved) writeDraftMap(map, { immediate: true });
  const fMap = readFailedMap();
  let fMoved = false;
  for (const key of Object.keys(fMap)) {
    const prefix = key.startsWith('human-memory:note:') ? 'human-memory:note:'
      : key.startsWith('human-memory:note-folder:') ? 'human-memory:note-folder:' : '';
    if (!prefix) continue;
    const to = by(key.slice(prefix.length));
    if (!to) continue;
    const nextKey = prefix + to;
    if (nextKey !== key) {
      fMap[nextKey] = fMap[key];
      delete fMap[key];
      fMoved = true;
    }
  }
  if (fMoved) writeFailedMap(fMap, { immediate: true });
});
/** What lies over the margin goes: a question is never asked out of sight. */
const uncover = about => { if (about.P) emit('ask:beside', { P: about.P }); };
async function putBackAndAsk(o, t) {
  if (!t?.leftOut || t.puttingBack) return;
  t.puttingBack = true;
  const { workId, ref, kind, label } = t.leftOut;
  try {
    const res = await api('POST', '/api/works/' + encodeURIComponent(workId) + '/knows/leave-out', {
      ref,
      kind,
      label: label || '',
      leaveOut: false,
    });
    if (open === o) {
      o.view.setLeftOut(workId, (res.leftOut || []).map(x => x.ref));
      announce('Included again for this book.');
      ask(o, { agent: t.by, retry: t });
    }
  } catch (e) {
    toast(e.message, 6000);
  } finally {
    t.puttingBack = false;
  }
}
/** Agents may read what was private from now on, and it is asked again. x: { shut }, what was refused. */
async function letIn(x, then) {
  if (x.opening) return; // a second press of the same hand
  x.opening = true;
  try {
    await (await import('./places/agents-see.js')).letRead(x.shut, shutName(x.shut));
    then();
  } catch (e) {
    toast(e.message, 6000);
  } finally {
    x.opening = false;
  }
}
function begin(about, { id = null, turns = [], crux = null, keptNote = null } = {}) {
  ordersCome(); openedOut().catch(() => {}); // what sending and opening out need, while you write
  uncover(about);
  const o = { about, id, turns, crux, keptNote, run: null, out: null, mark: null, extra: '', refusedDraft: '', failedDraft: null, hadDraft: false, skipDraft: false, hash: whereOf(about), from: cameFrom() };
  o.view = dialogue({
    two: true,
    quick: about.place === 'reader' ? () => switchToQuick(o) : null,
    work: (q, a) => workOn(o, q, a),
    send: words => send(o, words),
    retryFailed: () => {
      const fail = o.failedDraft;
      if (!fail || o.run) return;
      o.failedDraft = null;
      clearFailed(draftSlotOf(o.about), { immediate: true });
      const words = fail.question;
      if (holds(o.view.words, words)) o.view.words = without(o.view.words, words);
      o.extra = without(o.extra, words);
      saveBoxDraft(o, o.view.words, '', { immediate: true });
      const have = usableAgents(knownAgentList() || []);
      const named = addressee(words, have);
      const say = withoutHandle(words, have) || words;
      if (!named && Array.isArray(fail.agents) && fail.agents.length > 1) {
        const both = fail.agents.filter(a => !have.length || have.includes(a));
        if (both.length > 1) {
          askTwo(o, say, both);
          return;
        }
      }
      const agent = named || (fail.agent && have.includes(fail.agent) ? fail.agent : o.view.agent);
      if (agent) o.view.draw({ agent, notice: '' });
      ask(o, { agent: agent || fail.agent, prompt: say });
    },
    through: () => through(o.about),
    errand: (yes = true) => errand(o, yes),
    stop: () => stop(o),
    again: t => ask(o, { agent: t.by, retry: t }),
    againAsDefault: t => ask(o, { agent: t.by, retry: t, model: '' }),
    stronger: t => {
      if (t.route?.kind) rememberEscalation(t.route.kind, wholeOf(o.about)?.id);
      const q = exchanges(o.turns).find(x => x.answers.includes(t))?.asked?.text || '';
      if (q) ask(o, { agent: t.by, prompt: q, trigger: 'stronger', model: t.route?.strongerModel || 'auto' });
    },
    recall: t => recall(o, t),
    unkeep: (t, id) => unkeep(o, t, id),
    loadKnows: workId => loadBookKnows(o, workId),
    leaveOut: (workId, item, out) => toggleBookLeftOut(o, workId, item, out),
    wordContext: () => wordHorizon(o.about),
    wordMet: async (word, chosen) => {
      const ctx = wordHorizon(o.about);
      if (!ctx?.workId || (chosen && !/\p{Lu}/u.test(word))) return null;
      const { openBook: openReaderBook } = await import('../reader/book.js');
      const book = openReaderBook({ A, api }, ctx.workId);
      if (!book) return null;
      await book.words();
      return book.met(word, { textId: ctx.upTo || ctx.textId, block: ctx.upToBlock || ctx.blockId });
    },
    named: shutName,
    open: t => letIn(t, () => { if (open === o) ask(o, { agent: t.by, retry: t }); }),
    putBack: t => putBackAndAsk(o, t),
    openForAll: shut => letIn(shut, () => { if (open === o) { if (o.view.attended) o.view.focus(); o.view.submit(); } }), // the button goes: the keyboard is in the line, also when it is refused once more
    too: agent => ask(o, { agent, blind: true }),
    lay: t => inOneBreath('', () => lay(o, t)),
    earlier: () => showLastAnswer(),
    out: () => openOut(o),
    keepNote: () => keepAskAsNote(o),
    remove: () => removeAsk(o),
    close: backOutOfAsk,
    grown: () => { if (open === o && !o.out) { if (o.leaf) o.leaf.place(); else { settleCard(o.at); keepInView(o, true); } } },
    chosen: () => wear(o),
    askAnyway: (id) => {
      o.allowOnce = id;
      o.signedOutAgent = null;
      o.lacks = false;
      const list = agentListNow() || [];
      const have = readyAgents(list);
      const agents = have.includes(id) ? have : [id, ...have];
      o.view.draw({ agents, agent: id, agentList: list, notice: '', shut: null });
      if (o.view.words.trim()) o.view.submit();
      else o.view.focus();
    },
    typed: () => {
      if (o.failedDraft && !holds(o.view.words, o.failedDraft.question)) {
        o.failedDraft = null;
        clearFailed(draftSlotOf(o.about), { immediate: false });
        draw(o);
      }
      saveBoxDraft(o, o.view.words, '', { immediate: false });
      if (heed(o)) draw(o, '');
    },
  });
  offerSkills(o.view.el.querySelector('.dl-line'), () => {
    const anchor = anchorOf(o.about);
    return anchor?.ref || anchor?.textId || anchor?.refs?.[0];
  });
  // However it grows, with an answer, a slip or a line that came late, the page beside it grows too.
  new ResizeObserver(() => { if (open === o && !o.out && o.view.el.isConnected) { if (o.leaf) { if (!o.leaf.dragged) o.leaf.place({ refit: true }); } else { settleCard(o.at); keepInView(o, true); } } }).observe(o.view.el);
  o.back = () => openOut(o, false);
  return show(o);
}
function show(o) {
  o.mark = markWords(o.about.range, o.view.agent);
  if (o.mark) getSelection().removeAllRanges();
  document.querySelectorAll('.selbar').forEach(b => { b.hidden = true; });
  window.dispatchEvent(new CustomEvent('alexandria:rail-corner'));
  open = o;
  syncKept(o);
  stand(o);
  draw(o);
  return o;
}
/** The words wear the colour of the agent that answers, every piece of them; until it is known who is here, of the one that answered last. */
function wear(o) {
  const agent = o.view.agent || lastOf(o)?.by;
  if (o.leaf && agent) o.leaf.setAgent(agent);
  if (o.at && o.at.item) o.at.item.agent = agent;
  if (o.mark && agent) for (const m of [o.mark, ...(o.mark.rest || [])]) m.dataset.agent = agent;
}
const lastOf = o => [...o.turns].reverse().find(t => t.by !== 'you');
const canOpen = about => !!(about.P && about.blockId && about.quote);
const canWorkHere = about => (about.place === 'studio' && Boolean(state.place?.work)) || (about.place === 'human-memory' && Boolean(state.place?.canWork?.()));
function isConversationKept(o) {
  const kn = o?.keptNote;
  if (!kn || !kn.path) return false;
  const keptIds = new Set(Array.isArray(kn.keptTurnIds) ? kn.keptTurnIds : []);
  let idx = 0, count = 0;
  for (const t of o.turns || []) {
    idx += 1;
    if (!t || t.by === 'you' || t.status !== 'done' || !String(t.text || '').trim()) continue;
    count += 1;
    if (!keptIds.has(t.id || `idx-${idx}`)) return false;
  }
  return count > 0;
}
function readingOf(about) {
  if (!about) return { verb: 'is answering', target: '' };
  if (about.place === 'reader') {
    const ch = about.textId && A.get(about.textId);
    const title = ch?.title || wholeOf(about)?.title || '';
    return title ? { verb: 'reads', target: title } : { verb: 'reads this page', target: '' };
  }
  if (about.place === 'human-memory') {
    const title = about.title || (about.ref?.startsWith('note:') ? shutName(about.ref) : '');
    return title ? { verb: 'reads', target: title } : { verb: 'reads this note', target: '' };
  }
  if (about.place === 'studio') {
    const ch = about.textId && A.get(about.textId);
    return ch?.title ? { verb: 'reads', target: ch.title } : { verb: 'reads the draft', target: '' };
  }
  const title = about.title || (about.ref && A.get(about.ref) ? A.label(about.ref) : '');
  return title ? { verb: 'reads', target: title } : { verb: 'is answering', target: '' };
}
function draw(o, notice, shut = null) {
  const { about } = o; // asked beside a new note: once it has a file, that is what the question is about
  if (!about.P && !about.ref && !about.refs && about.of?.ref) {
    const prevMem = about._memKey;
    Object.assign(about, { ref: about.of.ref, title: about.of.title });
    o.hash = whereOf(about);
    if (prevMem && memoryDrafts.has(prevMem)) {
      const moved = memoryDrafts.get(prevMem);
      memoryDrafts.delete(prevMem);
      const nextSlot = draftSlotOf(about);
      if (nextSlot.persist && moved) setDraft(nextSlot, joinDraft(moved, o.view.words), { immediate: false });
    }
  }
  o.view.draw({ place: about.place, reading: readingOf(about), agentList: agentListNow() || [], canWork: !!o.id && (o.toWork || canWorkHere(about) || (about.place === 'reader' && lastProject())) && !shut, hasEarlier: !o.turns.length && Boolean(latestSavedAnswer()), canKeep: !!o.id && !shut, keptNote: isConversationKept(o), keepingNote: !!o.keepingNote, canRemove: !o.run && !shut && (Boolean(o.id) || o.turns.some(t => t.status === 'failed' || t.status === 'stopped')), turns: o.turns, crux: o.crux, failedDraft: o.failedDraft, title: o.about.P ? null : o.about.title, out: !!o.out, opens: canOpen(o.about) || twoOf(o), ...(notice == null ? {} : { notice, shut }) });
  syncKept(o);
  wear(o);
  // Asked on, two answers that faced each other make room for the next one.
  if (o.out && o.out.two !== twoOf(o)) openOut(o, canOpen(o.about) || twoOf(o)); else if (o.out) o.out.draw();
}
async function findWho(o, force = false) {
  let list = force ? null : knownAgentList();
  try { list = list || (await findAgents(force)); } catch (e) { draw(o, 'The server cannot be reached.'); return; }
  const have = readyAgents(list), last = lastOf(o);
  if (have.length && o.allowOnce && have.includes(o.allowOnce)) o.allowOnce = null;
  const shown = !have.length && o.allowOnce && usableAgents(list).includes(o.allowOnce) ? [o.allowOnce] : have;
  const chosen = (!have.length && o.allowOnce && shown.includes(o.allowOnce)) ? o.allowOnce : pickAgent(have, list, last?.by);
  o.view.draw({ agents: shown, agent: chosen, agentList: list, notice: '', shut: null });
  if (o.view.words.trim()) heed(o);
  draw(o);
}

on('agents:yours', () => {
  if (open) findWho(open);
});

// You may have been away to install or sign in to one: re-probe on window focus even after the 15 s cache expires.
addEventListener('focus', async () => {
  const o = open, list = knownAgentList();
  if (list && readyAgents(list).length && !(o && (o.signedOutAgent || hasAnySignedOut(list)))) return;
  invalidateAgents(); // whoever asks next looks again
  if (!o) return;
  const hadReady = list ? readyAgents(list).length > 0 : false;
  await findWho(o, true);
  if (open === o && !hadReady && readyAgents(agentListNow() || []).length && o.view.attended) o.view.focus();
});

/** Whoever you name with @ goes, among your taken agents. A signed-out or unresolved named agent never routes elsewhere. */
function heed(o) {
  const list = agentListNow();
  if (!list) {
    if (/^\s*@[a-zA-Z]+/.test(o.view.words)) findWho(o);
    return true;
  }
  const addressed = addressedAgent(o.view.words, list);
  const { agent: named, signedOut } = addressed;
  if (signedOut && named !== o.allowOnce) {
    o.signedOutAgent = named;
    Object.assign(o, { named, lacks: true });
    o.view.draw({
      notice: signedOutNotice(named, {
        onLeave: () => closeAsk(),
        onAskAnyway: (id) => {
          o.allowOnce = id;
          o.signedOutAgent = null;
          o.lacks = false;
          if (open === o) o.view.submit();
        },
      }),
    });
    return false;
  }
  if (addressed.unresolved) {
    o.signedOutAgent = null;
    Object.assign(o, { named: null, lacks: true });
    o.view.draw({ notice: unresolvedHandleNotice(addressed) });
    return false;
  }
  if (o.signedOutAgent || o.lacks) {
    o.signedOutAgent = null;
    o.lacks = false;
    o.view.draw({ notice: '' });
  }
  if (named === o.named && !o.lacks) return true;
  if (named) o.view.draw({ agent: named, notice: '' });
  Object.assign(o, { named, lacks: false });
  o.slip?.look();
  return true;
}
function wholeOf(about) {
  const id = about.textId || about.ref, x = A.get(id);
  const book = x && (/^(work|manuscript)$/.test(A.typeOf(id)) ? x : A.get(x.workId || x.manuscriptId));
  return book && (book.anchorTexts || book.chapters || []).length ? book : null;
}
function through(about) {
  if (!['reader', 'studio'].includes(about.place) || !wholeOf(about)) return null;
  return about.place === 'studio' ? 'Look through the whole draft' : 'Look through the whole book';
}

/** The question goes off with an agent that reads for it: this book or draft, a shelf, or what you choose on the errands' page. The words you chose go along. */
async function errand(o, yes) {
  if (yes && !knownAgentList()) { await findAgents().catch(() => {}); if (open !== o || o.slip) return; } // one may have been installed since
  if (!yes) {
    const original = exchanges(o.turns).at(-1)?.asked?.text;
    o.named = null;
    o.lacks = false;
    o.slip = null;
    if (o.view.words === original) o.view.words = '';
    o.view.draw({ slip: null, agent: o.beforeReading, notice: '' });
    delete o.beforeReading;
    wear(o);
    o.view.focus();
    return;
  }
  const last = exchanges(o.turns).at(-1);
  const list = agentListNow() || [];
  const have = readyAgents(list);
  const by = last?.answers.findLast(t => t.status === 'done' && have.includes(t.by))?.by || have[0];
  const { about } = o, book = wholeOf(about);
  if (!book || !by || !last.asked?.text || open !== o) return;
  if (o.view.words.trim()) return;
  o.beforeReading = o.view.agent;
  o.view.words = last.asked.text;
  o.view.draw({ agents: have, agent: pickAgent(have, list, by) });
  heed(o);
  const gone = () => { if (open === o) closeSent(o); };
  const question = () => withoutHandle(o.view.words, have), anchor = about.chosen ? anchorOf(about) : null;
  const s = o.slip = slip({ book: book.id, anchor, agent: () => (o.lacks ? null : o.view.agent), question, cancel: () => errand(o, false), gone });
  o.view.draw({ slip: s });
  s.focus({ preventScroll: true });
}

// Take the place before the writer moves into the field. The dialogue uses
// the same read-only route as any other question.
export function answerHere() {
  const here = passage();
  return ({ words, agent, reads, about, quote, allowOnce = null }, resume) => {
    closeAsk();
    if (about?.path) {
      here.ref = 'note:' + about.path;
      here.quote = quote || '';
      if (!about.part) delete here.chosen;
    } else if (about && !about.part) {
      // Writer broadened Studio scope from selected words to a chapter or the whole novel.
      here.quote = '';
      delete here.chosen;
      delete here.range;
      delete here.blockRefs;
      const msId = here.textId?.split('/')[0] || state.route.arg?.split('/')[0];
      if (msId) {
        const scoped = about.n ? `${msId}/${String(about.n).padStart(2, '0')}` : msId;
        here.ref = scoped;
        here.textId = scoped;
      }
    }
    const o = begin(here);
    o.skipDraft = true;
    o.allowOnce = allowOnce || null;
    o.toWork = draft => resume({ ...draft, reads, about });
    o.view.words = words;
    o.view.draw({ agent });
    o.view.focus();
    findWho(o).then(() => {
      if (open !== o) return;
      o.view.draw({ agent });
      o.view.submit();
    });
  };
}

function lastProject() {
  const [id, chapter] = String(store.get('last.studio', '') || '').split('/');
  const ms = A.manuscripts.find(m => m.id === id) || A.manuscripts[0];
  return ms && { id: ms.id, chapter: ms.id === id && /^\d+$/.test(chapter) ? chapter : null };
}

async function keepAskAsNote(o) {
  if (open !== o || !o.id || isConversationKept(o) || o.keepingNote) return;
  const answers = o.turns.filter(t => t.by !== 'you' && t.status === 'done' && String(t.text || '').trim());
  if (!answers.length) return;
  o.keepingNote = true;
  draw(o);
  const { about } = o;
  const work = wholeOf(about);
  const source = work?.title || (about.textId && A.get(about.textId)?.title) || about.title || 'Reading';
  const link = about.place === 'reader' && about.textId
    ? '[' + source + '](#reader/' + about.textId + (about.blockId ? '?at=' + about.blockId : '') + ')'
    : '';
  try {
    const res = await api('POST', `/api/conversations/${encodeURIComponent(o.id)}/keep-note`, {
      source,
      quote: about.quote || '',
      link,
    });
    o.keepingNote = false;
    if (res?.conversation) {
      o.keptNote = res.conversation.keptNote || null;
      putSummons(o.id, summaryOf(o, res.conversation));
    }
    if (open === o) draw(o);
    announce(res?.updated ? 'Added to note in Notes.' : 'Kept in Notes.');
    refresh().catch(() => {});
  } catch (e) {
    o.keepingNote = false;
    if (open === o) draw(o, e?.message || 'Could not keep this answer.');
    else toast(e?.message || 'Could not keep this answer.', 6000);
  }
}

async function removeAsk(o) {
  if (o.run || o.removed) return;
  if (o.stopping) await o.stopping.catch(() => {});
  const id = o.id;
  if (!id) {
    o.removed = true;
    o.turns = [];
    if (open === o) closeAsk({ soft: true });
    else leave(o);
    return;
  }
  let deleted = false;
  for (let tries = 0; tries < 8; tries += 1) {
    try {
      await api('DELETE', '/api/conversations/' + encodeURIComponent(id));
      deleted = true;
      break;
    } catch (e) {
      if (e?.status === 409 && performance.now() < letGoBy && tries < 7) {
        await new Promise(r => setTimeout(r, 150));
        continue;
      }
      if (open === o) draw(o, e?.message || 'Could not remove this conversation.');
      else toast(e?.message || 'Could not remove this conversation.', 6000);
      return;
    }
  }
  if (!deleted) return;
  o.removed = true;
  putSummons(id, null);
  const { P } = o.at || {};
  if (P) {
    for (const old of [...P.items.left].filter(i => i.summons === id || i.said === id)) {
      const idx = P.items.left.indexOf(old);
      if (idx >= 0) P.items.left.splice(idx, 1);
      if (old.el && old.el !== o.view.el) old.el.remove();
    }
    P.flow?.settle?.(P);
  }
  emit('archive:changed', { changes: [{ kind: 'summons', id }] });
  if (open === o) closeAsk({ soft: true });
  else leave(o);
  refresh().catch(() => {});
  state.place?.follow?.();
  toast('Removed.', 7000, {
    label: 'Step back',
    run: async () => {
      try {
        const { conversation } = await api('POST', '/api/conversations/' + encodeURIComponent(id) + '/restore');
        if (conversation) putSummons(id, summaryOf(o, conversation));
        emit('archive:changed', { changes: [{ kind: 'summons', id }] });
        await refresh().catch(() => {});
        state.place?.follow?.();
        announce('Put back.');
      } catch (e) {
        toast(e?.message || 'Could not put this back.', 6000);
      }
    },
  }, { keepAcrossPlaces: true });
}

async function workOn(o, q, a) {
  if (open !== o || !o.id || !q?.text || !a?.text) return;
  const localWork = !o.toWork && canWorkHere(o.about);
  const project = !o.toWork && !localWork && lastProject();
  if (!o.toWork && !localWork && !project) return;
  const source = { threadId: o.id, replyToTurnId: a.id };
  try {
    const preview = await api('POST', '/api/privacy/preview', { ...source, agent: a.by, includeQuestion: true });
    if (open !== o) return;
    if (!preview.allowed) {
      return draw(o, preview.leftOut
        ? `${preview.leftOut.label || 'This'} is left out for this book.`
        : 'This answer is private.');
    }
    const typed = o.view.words;
    const draft = {
      agent: a.by, source,
      words: [typed, q.text, o.about.quote && '“' + o.about.quote + '”', agentName(a.by) + ' — ' + a.text].filter(Boolean).join('\n\n'),
    };
    closeSent(o);
    if (o.toWork) return o.toWork(draft);
    if (localWork) {
      if (!await state.place?.work?.(draft)) {
        unsaidFor(o.about, typed);
        toast('The project could not be opened.');
      }
      return;
    }
    go('#studio/' + project.id + (project.chapter ? '/' + project.chapter : ''));
    // On a first visit the Studio module itself may still be loading.
    await state.place?.arriving;
    // Studio can fill in its chapter in the address. The mounted project checks its own id.
    if (state.route.surface !== 'studio' || !await state.place?.work?.({ ...draft, id: project.id })) {
      unsaidFor(o.about, typed);
      toast('The project could not be opened.');
    }
  } catch (e) { if (open === o) draw(o, e.message); else toast(e.message); }
}

function switchToQuick(o) {
  if (open !== o) return;
  const about = { ...o.about };
  const from = o.from;
  const words = o.view.words.trim();
  const extra = o.extra || '';
  const agent = o.view.agent;
  const carried = joinDraft(extra, words);
  const slot = draftSlotOf(about);
  // Keep what the person typed until Quick actually sends it or clears it by hand.
  if (carried) setDraft(slot, carried, { immediate: true });
  o.view.words = '';
  o.extra = '';
  o.hadDraft = false;
  closeAsk();
  if (about.P && about.block?.isConnected && about.quote) {
    const r = wordsIn(about.P, about.block, about);
    if (r) about.range = r;
  }
  openQuickAsk({ about, from, words: carried, agent });
}

let quickAbout = null, quickAt = '', quickHeld = null, quickTurn = 0; // what the quick question is about, the page it was asked on, and its marked words
/** Quick Ask (Shift+A in Reader, Alt+Shift+A elsewhere): one line at the chosen words in the shared leaf. */
export async function openQuickAsk(opts = {}) {
  const about = opts?.about || passage();
  if (opts?.unchosen) delete about.chosen;
  const from = opts?.from !== undefined ? opts.from : cameFrom();
  closeAsk();
  // What it needs may take a moment: nothing opens where you have gone on, or begun something else meanwhile.
  const surface = state.route.surface, mine = ++quickTurn, still = () => mine === quickTurn && !open && state.route.surface === surface && (!about.P || about.P.col.isConnected);
  let list = knownAgentList();
  if (!list) {
    try { list = await findAgents(); } catch { list = agentListNow() || []; }
  }
  if (!quick) try { quick = await import('./quick-ask.js'); } catch { if (opts?.words) unsaidFor(about, opts.words); toast('That did not open. Try again.'); return; }
  const renaming = pendingRename(about.refs || about.ref);
  if (renaming) {
    await renaming;
    if (!still()) { if (opts?.words) unsaidFor(about, opts.words); return; }
    if (about.ref && state.about?.ref && about.ref !== state.about.ref && about.ref.startsWith('note:')) {
      Object.assign(about, { ref: state.about.ref, title: state.about.title || shutName(state.about.ref) });
    }
  }
  if (!still()) { if (opts?.words) unsaidFor(about, opts.words); return; }
  const baseAnchor = anchorOf(about);
  const quickClean = about.quote ? String(about.quote).replace(/\u00ad/g, '') : '';
  const quickAnchor = baseAnchor && about.P && Number.isInteger(about.from) && about.from >= 0
    ? { ...baseAnchor, start: about.from, ...(quickClean && (!about.blockRefs || about.blockRefs.length <= 1) ? { end: about.from + quickClean.length } : {}) }
    : baseAnchor;
  const bookId = wholeOf(about)?.id;
  const pending = opts?.resumeSession || quick.peekPendingQuick({ anchorPayload: quickAnchor, place: about.place, book: bookId, chosen: Boolean(about.chosen) });
  if (pending?.anchorPayload && about.P && about.P.col?.isConnected && !about.chosen) {
    const pa = pending.anchorPayload;
    const pBlock = pa.block && blockOf(about.P, pa.block, pa);
    if (pBlock) {
      about.block = pBlock;
      about.blockId = pBlock.dataset.block;
      if (pa.quote) about.quote = pa.quote;
      if (Number.isInteger(pa.start)) about.from = pa.start;
      const pRange = wordsIn(about.P, pBlock, { quote: pa.quote || '', from: pa.start });
      if (pRange) about.range = pRange;
    }
  }
  const slot = draftSlotOf(about);
  if (pending && opts?.words) unsaidFor(about, opts.words);
  const existingDraft = getDraft(slot);
  const carried = pending
    ? ''
    : joinDraft(opts?.words, opts?.words && holds(existingDraft, opts.words) ? without(existingDraft, opts.words) : existingDraft);
  if (carried) setDraft(slot, carried);
  const have = readyAgents(list);
  const usable = usableAgents(list);
  const addressed = addressedAgent(carried, list);
  const oneShotAgent = opts?.askAnywayAgent && usable.includes(opts.askAnywayAgent) ? opts.askAnywayAgent : null;
  const agent = pending?.agent || oneShotAgent || (addressed.agent && !addressed.signedOut ? addressed.agent : null) || pickAgent(have, list, opts?.agent);
  let mark = agent ? markWords(about.range, agent) : null;
  if (mark) getSelection().removeAllRanges();
  document.querySelectorAll('.selbar').forEach(b => { b.hidden = true; });
  window.dispatchEvent(new CustomEvent('alexandria:rail-corner'));
  const holder = { about, mark, extra: '' };
  quickAbout = about; quickAt = whereOf(about); quickHeld = holder;
  document.addEventListener('scroll', goesOn, { capture: true, passive: true });
  const reopenQuick = async (session) => {
    const pa = session?.anchorPayload || {};
    let targetHash = '';
    if (session?.place === 'reader' && pa.textId) {
      targetHash = `#reader/${pa.textId}${pa.block ? '?at=' + pa.block : ''}`;
    } else if (pa.ref && hrefFor(pa.ref)) {
      targetHash = hrefFor(pa.ref);
    }
    const wantSurface = session?.place || state.route.surface;
    const needNav = Boolean(targetHash && (state.route.surface !== wantSurface || (pa.textId && state.route.arg !== pa.textId)));
    if (needNav) {
      go(targetHash);
      if (state.place?.arriving) {
        const { route } = state;
        await state.place.arriving;
        if (state.route !== route) return;
      } else {
        const { route } = state;
        await new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r)));
        if (state.route !== route) return;
      }
    }
    openQuickAsk({ resumeSession: session });
  };
  const failSlot = !pending ? getFailed(slot) : null;
  const failedDraft = failSlot && holds(carried, failSlot.question) ? failSlot : null;
  const started = quick.startQuickAsk({
    agent,
    anchor: () => anchorRectOf(holder),
    bounds: () => pageBoundsOf(about.P, about, anchorRectOf(holder)),
    preferMargin: Boolean(about.P && about.place === 'reader'),
    preferFacing: Boolean(about.P && about.place === 'reader'),
    marginRects: about.P ? () => visibleReadingRects(about.P) : null,
    initialWords: carried,
    failedDraft,
    draftKept: slot.persist,
    chosen: Boolean(about.chosen),
    resumeSession: opts?.resumeSession || null,
    onReopen: reopenQuick,
    getDraft() {
      holder.extra = '';
      return getDraft(slot);
    },
    onDraftChange(words, { immediate = false } = {}) {
      setDraft(slot, joinDraft(holder.extra, words), { immediate });
    },
    onSent(sentWords) {
      if (sentWords) {
        holder.extra = without(holder.extra, sentWords);
        dropAsked({ about }, sentWords);
      } else {
        setDraft(slot, holder.extra, { immediate: true });
      }
    },
    onSaveDraft(words, failInfo = null) {
      if (String(words || '').trim()) unsaidFor(about, words);
      if (failInfo?.question) setFailed(slot, failInfo, { immediate: true });
    },
    oneShotAgent,
    onAskAnyway(id) {
      openQuickAsk({ about, from, askAnywayAgent: id });
    },
    onReady(id) {
      openQuickAsk({ about, from, agent: id });
    },
    book: bookId,
    anchorPayload: quickAnchor,
    place: about.place,
    from,
    onKeep(saved) {
      if (!saved?.id) return;
      putSummons(saved.id, {
        id: saved.id,
        agent: saved.agent,
        ...(saved.model ? { model: saved.model } : {}),
        date: saved.date || new Date().toLocaleDateString('sv'),
        anchor: saved.anchor || anchorOf(about),
        prompt: saved.prompt,
        response: saved.response,
        followups: [],
        residue: saved.residue || { gloss: '', crossrefs: [], memory: [] },
      });
      if (about.P && about.P.col.isConnected && !about.P.items.left.some(i => i.summons === saved.id || i.said === saved.id)) {
        mark ||= markWords(wordsIn(about.P, about.block, about), saved.agent);
        const item = {
          summons: saved.id,
          said: saved.id,
          kind: 'agent',
          anchor: mark || about.block,
          block: about.blockId,
          start: about.from,
          agent: saved.agent,
          el: glossOf({ id: saved.id, turns: saved.turns, anchor: saved.anchor }),
        };
        about.P.items.left.push(item);
        about.P.left.append(item.el);
        about.P.flow?.settle?.(about.P);
        about.P.lay?.();
      }
      refresh().catch(() => {});
    },
    onRemove(removedId) {
      if (about.P && about.P.col.isConnected) {
        for (const old of [...about.P.items.left].filter(i => i.summons === removedId || i.said === removedId)) {
          const idx = about.P.items.left.indexOf(old);
          if (idx >= 0) about.P.items.left.splice(idx, 1);
          old.el?.remove();
        }
        if (mark) mark = unmark(mark);
        about.P.flow?.settle?.(about.P);
        about.P.lay?.();
      }
    },
    onOpenConversation(id) {
      if (id) showQuestion(id);
    },
    onClose({ kept }) {
      if (quickHeld === holder) { quickAbout = quickHeld = null; document.removeEventListener('scroll', goesOn, true); }
      if (!kept && mark) mark = unmark(mark);
    },
  });
  holder.leaf = started.leaf;
  holder.draftToKeep = started.draftToKeep;
  holder.isEditing = started.isEditing;
}

export function openAsk({ direct = false, unchosen = false } = {}) {
  dismissRailPeek();
  if (!direct && (state.place?.ask?.() || state.about?.ask?.())) return;
  const about = passage(), page = about.P, inEditor = page && page.getEditorSelection && page.getEditorSelection();
  if (unchosen) delete about.chosen;
  const same = !!open && !!about.quote && about.quote === open.about.quote && about.textId === open.about.textId && about.nth === open.about.nth; // these words, in this place, are asked about already
  const chosen = !same && (!getSelection().isCollapsed || !!(inEditor && inEditor.quote));
  if (open && !chosen) { uncover(open.about); open.view.focus(); keepInView(open); return; }
  if (!open && !chosen && !about.P) {
    const live = liveDockComing(about);
    if (live) { reopenComing(live); return; }
    const otherLive = streamingSummonHere(about);
    if (otherLive) { openThread(otherLive, null); return; }
  }
  closeAsk();
  quick?.closeQuickAsk?.();
  clearGhosts();
  for (const el of document.querySelectorAll('.dlg[data-ov-leaving], .ask-dock[data-ov-leaving]')) el.remove();
  quickTurn++; // a quick question still on its way does not open after this one
  const o = begin(about);
  const loaded = loadDraftInto(o);
  const fail = failedFor(o.about);
  if (fail && holds(loaded, fail.question)) {
    o.failedDraft = fail;
    draw(o);
  }
  findWho(o);
  o.view.focus(loaded);
  if (o.view.words.trim()) heed(o);
  requestAnimationFrame(() => { if (open === o && !o.out && !o.turns.length && !o.run) keepInView(o); }); // asked at the foot of the window
}

/** What you wrote is on its way: true if it could be sent. */
function send(o, words) {
  const list = agentListNow();
  if (!list) {
    if (!o.waitingList) {
      o.waitingList = true;
      findWho(o).then(() => {
        o.waitingList = false;
        if (open !== o) return;
        const fresh = agentListNow();
        if (!fresh) {
          const addr = addressedAgent(o.view.words, null);
          if (addr.unresolved) draw(o, unresolvedHandleNotice(addr));
          return;
        }
        if (o.view.words.trim() === words.trim()) o.view.submit();
      });
    }
    return false;
  }
  const have = readyAgents(list);
  const usable = usableAgents(list);
  const allow = o.allowOnce || null;
  const addressed = addressedAgent(words, list);
  if (addressed.signedOut && addressed.agent !== allow) {
    o.signedOutAgent = addressed.agent;
    o.lacks = true;
    o.view.draw({
      notice: signedOutNotice(addressed.agent, {
        onLeave: () => closeAsk(),
        onAskAnyway: (id) => {
          o.allowOnce = id;
          o.signedOutAgent = null;
          o.lacks = false;
          if (open === o) o.view.submit();
        },
      }),
    });
    return false;
  }
  if (addressed.unresolved) {
    o.signedOutAgent = null;
    o.lacks = true;
    draw(o, unresolvedHandleNotice(addressed));
    return false;
  }
  const named = addressed.agent, agent = named || o.view.agent, say = addressed.text;
  if (!say) return false;
  if (o.failedDraft) {
    o.failedDraft = null;
    clearFailed(draftSlotOf(o.about), { immediate: true });
  }
  if (!named && !o.turns.length && o.view.two) { askTwo(o, say); return false; }
  if (!agent) { // sent before it was known who is here
    findWho(o).then(() => { if (open === o && o.view.agent) o.view.submit(); });
    return false;
  }
  const allowedByAnyway = Boolean(allow && agent === allow && usable.includes(agent));
  if (!allowedByAnyway && have.length && !have.includes(agent)) {
    if (isAgentSignedOut(agent, list)) {
      o.signedOutAgent = agent;
      o.view.draw({
        notice: signedOutNotice(agent, {
          onLeave: () => closeAsk(),
          onAskAnyway: (id) => {
            o.allowOnce = id;
            o.signedOutAgent = null;
            if (open === o) o.view.submit();
          },
        }),
      });
      return false;
    }
    draw(o, agentName(agent) + ' is not among your agents.');
    return false;
  }
  if (!allowedByAnyway && !have.length && isAgentSignedOut(agent, list)) {
    findWho(o);
    return false;
  }
  const renaming = pendingRename(o.about.refs || o.about.ref);
  if (renaming) {
    if (!o.waitingRename) {
      o.waitingRename = true;
      renaming.finally(() => { o.waitingRename = false; if (open === o && !o.run) o.view.submit(); });
    }
    return false;
  }
  const coming = !o.toWork && !o.turns.length && !o.waited && ordersCome();
  if (coming) { coming.then(() => { o.waited = true; if (open === o) o.view.submit(); }); return false; } // once: if it did not come, what you say is a question
  o.allowOnce = null;
  if (!isAgentSignedOut(agent, list)) store.set('lastAgent', agent);
  const nextAgent = have.length && !have.includes(agent) ? pickAgent(have, list) : agent;
  o.view.draw({ agents: have, agent: nextAgent || agent, notice: '' });
  // In the Graph a request is about the drawing, unless you chose something in it to ask about.
  if (!o.toWork && !o.turns.length && shouldArrange(say, o.about.place === 'graph' && (o.about.ref || o.about.refs) ? 'reader' : o.about.place)) {
    closeSent(o);
    startArrange({ agent, request: say, place: o.about.place, blockId: o.about.blockId, lost: () => unsaidFor(o.about, words.trim()) });
  } else {
    if (!o.skipDraft) {
      const slot = draftSlotOf(o.about);
      if (o.extra) {
        o.hadDraft = true;
        setDraft(slot, o.extra, { immediate: true });
      } else if (o.hadDraft) {
        setDraft(slot, '', { immediate: true });
        o.hadDraft = false;
      }
    }
    ask(o, { agent, prompt: say });
  }
  return true;
}

/** The question goes to two or three at once, and their answers have a page of their own. The words stay here until it is on its way. */
async function askTwo(o, prompt, agents = o.view.two) {
  if (o.off) return;
  const chosenAgents = Array.isArray(agents) && agents.length ? [...agents] : o.view.two;
  o.off = true;
  draw(o, '');
  try {
    const renaming = pendingRename(o.about.refs || o.about.ref);
    if (renaming) await renaming;
    const { conversation: c } = await api('POST', '/api/two', { agents: chosenAgents, prompt, anchor: anchorOf(o.about), place: o.about.place });
    if (open === o) closeSent(o);
    else {
      const slot = draftSlotOf(o.about);
      setDraft(slot, getDraft(slot).replace(prompt, '').trim(), { immediate: true }); // closed meanwhile
    }
    go('#two/' + c.id);
  } catch (e) {
    o.off = false;
    const shut = e.data?.private; // of one agent the refused answer says it; here there is none yet
    if (!unloading && !o.skipDraft && prompt?.trim()) {
      keepRefused(o, prompt.trim(), {
        agent: chosenAgents?.[0] || null,
        ...(chosenAgents?.length > 1 ? { agents: chosenAgents } : {}),
        error: e.message || 'That could not be sent.',
        shut: shut || null,
        at: new Date().toISOString(),
      });
    }
    if (open === o) draw(o, shut ? shutName(shut) + ' is private.' : e.message || 'That could not be sent.', shut ? { shut } : null);
  }
}

// ---------- the answer ----------
const answerOf = s => [s.response, s.reply, s.text].map(x => (Array.isArray(x) ? x.join('\n\n') : x)).find(x => typeof x === 'string') || '';
/** The turns of a conversation. The archive's list has the first question and answer, and what followed them; whole() has the rest. */
const turnsOf = s => (Array.isArray(s.turns) && s.turns.length ? s.turns
  : [...[{ by: 'you', text: withoutHandle(String(s.prompt || '')) }, { by: s.agent, text: answerOf(s) }, ...(s.followups || []).map(f => ({ by: f.who, text: f.text }))].slice(0, s.broke?.from), ...(s.broke?.turns || [])]
    .map((t, i) => ({ status: 'done', ...t, id: 'turn-' + (i + 1) })));

// What an answer kept of you, or forgot, stands under it for as long as that is so, in every window.
const lookAgain = () => { if (open && open.id && !open.run) whole(open); };
on('forgotten', lookAgain);
onFiles('agent-memory', lookAgain);
/** Brings back what an answer forgot, and nothing else. */
async function recall(o, t) {
  const ids = t.forgot, step = hand.forgetting(ids);
  delete t.forgot;
  draw(o);
  o.view.focus();
  if (step !== null) { hand.stepBackBatch(step); return; }
  try { for (const id of ids) await api('POST', '/api/agent-memory/' + encodeURIComponent(id) + '/restore', { note: 'Stepped back.' }); } catch (e) { toast(e.message, 6000); }
  lookAgain();
}
/** Takes back one sentence an answer kept, and nothing else. */
async function unkeep(o, t, id) {
  t.kept = t.kept.filter(k => k.id !== id);
  draw(o);
  o.view.focus();
  try { await api('PATCH', '/api/agent-memory/' + encodeURIComponent(id), { action: 'withdraw', agent: t.by, reason: 'Stepped back.' }); } catch (e) { toast(e.message, 6000); }
  lookAgain();
}

async function loadBookKnows(o, workId) {
  if (!workId || o.knowsLoaded?.has(workId)) return;
  o.knowsLoaded ||= new Set();
  o.knowsLoaded.add(workId);
  try {
    const res = await api('GET', '/api/works/' + encodeURIComponent(workId) + '/knows');
    if (open === o) o.view.setLeftOut(workId, (res.leftOut || []).map(x => x.ref));
  } catch {}
}
async function toggleBookLeftOut(o, workId, item, out) {
  try {
    const res = await api('POST', '/api/works/' + encodeURIComponent(workId) + '/knows/leave-out', {
      ref: item.ref,
      kind: item.kind,
      label: item.label || '',
      leaveOut: out,
    });
    if (open === o) {
      o.view.setLeftOut(workId, (res.leftOut || []).map(x => x.ref));
      announce(out ? 'Left out for this book.' : 'Included again for this book.');
    }
  } catch (e) {
    toast(e.message, 6000);
  }
}

const coming = new Set(); // the dialogues, open or closed, in which an answer of this window is on its way
/** The paragraphs of a text that an answer is on its way about, also before its first word has come. */
export const comingAbout = textId => [...coming].map(o => o.about).filter(a => a.textId === textId && a.blockId).map(a => a.blockId);
let letGoBy = 0; // until then an answer you have just stopped may still be ending on the server
const letGo = new Map(); // conversation → the answer you stopped in it last, its words, and until when that may be so
const anchorOf = about => (about.P ? { textId: about.textId, block: about.blockId, quote: about.quote, ...(Number.isInteger(about.from) && about.from >= 0 ? { start: about.from } : {}), ...(about.blockRefs && { blockRefs: about.blockRefs }) }
  : about.refs ? { refs: about.refs, ...(about.places ? { places: about.places } : {}) } : about.ref ? { ref: about.ref, ...(about.quote && { quote: about.quote }) } : null);
/** What was private when you asked about it, by the name you know it by. */
const shutName = ref => (ref.startsWith('note:') ? ref.slice(5).split('/').at(-1).replace(/\.md$/i, '') : A.get(ref) ? A.label(ref) : 'This');
/** Last visible block on the currently open Reader page so the server never reads past what is in sight. */
function readerHorizonHint(about) {
  if (!about?.P || about.place !== 'reader') return null;
  const P = about.P;
  const scroller = P.col?.closest('.page-run, .scroller');
  if (!P.col || !scroller) return null;
  const s = scroller.getBoundingClientRect(), c = P.col.getBoundingClientRect();
  let lastBlock = null;
  for (const el of P.col.querySelectorAll('[data-block]')) {
    const rects = [...el.getClientRects()];
    if (rects.some(r => r.right > c.left + 1 && r.left < c.right - 1 && r.bottom > s.top + 1 && r.top < s.bottom - 1)) {
      lastBlock = el.dataset.block;
    } else if (lastBlock) break;
  }
  return lastBlock ? { pageEnd: { textId: P.id, block: lastBlock } } : null;
}

/** Book, chapter, and furthest reading place for word lookups inside an Ask dialogue on an open book. */
function wordHorizon(about) {
  const work = wholeOf(about);
  if (!work || A.typeOf(work.id) !== 'work') return null;
  const textId = about?.textId || about?.P?.id || state.place?.at?.textId || '';
  const hint = readerHorizonHint(about)?.pageEnd;
  const curBlock = (hint?.textId === textId ? hint.block : null) || about?.blockId || (state.place?.at?.textId === textId ? state.place.at.block : '') || '';
  const texts = work.anchorTexts || [];
  const rank = (p) => {
    if (!p?.textId) return [-1, -1];
    const ci = texts.indexOf(p.textId);
    const bm = /:(\d+)$/.exec(p.block || '');
    return [ci, bm ? Number(bm[1]) : -1];
  };
  const further = (a, b) => {
    const [ai, aj] = rank(a), [bi, bj] = rank(b);
    return bi > ai || (bi === ai && bj > aj) ? b : a;
  };
  const spot = { textId, block: curBlock };
  const reach = [
    store.get('place.' + work.id, null),
    store.get('furthest.' + work.id, null),
    state.place?.at?.textId && texts.includes(state.place.at.textId) ? state.place.at : null,
  ].reduce(further, spot);
  return {
    workId: work.id,
    textId: textId || reach?.textId || '',
    blockId: curBlock,
    upTo: reach?.textId || textId || '',
    upToBlock: reach?.block || '',
  };
}

/** Asks: a question of yours, the same one of a second agent (blind: it does not see the first answer), or once more. */
function ask(o, { agent, prompt = '', blind = false, retry = null, model = undefined, trigger = 'normal' }) {
  const { about } = o;
  const renaming = pendingRename(about.refs || about.ref);
  if (renaming) {
    renaming.finally(() => { if ((open === o || coming.has(o)) && !o.run) ask(o, { agent, prompt, blind, retry, model, trigger }); });
    return;
  }
  const refused = retry?.unsent && exchanges(o.turns).find(x => x.answers.includes(retry));
  if (refused?.asked?.unsent) o.turns = [...o.turns.filter(t => t !== refused.asked && t !== retry), refused.asked, retry]; // it is asked now, after all the others
  let turn = retry, question = (retry ? o.turns.slice(0, o.turns.indexOf(retry)) : o.turns).findLast(t => t.by === 'you');
  // Tried again, an answer beside another one is still asked for unseen.
  if (retry) blind = exchanges(o.turns).some(x => x.answers.includes(retry) && x.answers.some(t => t.by !== retry.by && t.text));
  const before = retry?.text || ''; // what it had said before it broke off
  if (retry && question?.text.trim()) { // it may have come back into the field, and is asked now
    const words = question.text.trim();
    if (holds(o.view.words, words)) o.view.words = without(o.view.words, words);
    o.extra = without(o.extra, words);
    o.refusedDraft = question.unsent ? words : ''; // until the server has it
    saveBoxDraft(o, o.view.words, o.refusedDraft);
  }
  if (retry) Object.assign(turn, { text: '', status: 'streaming', startedAt: Date.now(), error: null, errorCode: null, shut: null, leftOut: null });
  else {
    // unsent: until the server says something, nobody has them but this page
    if (prompt) o.turns.push((question = { id: 'mine-' + o.turns.length, by: 'you', text: prompt, status: 'done', unsent: true }));
    o.turns.push((turn = { id: 'theirs-' + o.turns.length, by: agent, text: '', status: 'streaming', startedAt: Date.now(), unsent: true }));
  }
  const known = !!(retry && o.id && !retry.unsent); // the archive has the question already
  const chosen = model !== undefined ? model : chosenModel(agent, about.place);
  const name = newRun();
  const horizonHint = readerHorizonHint(about);
  hear(o, { turn, question, before, name, url: '/api/summon', payload: { run: name, agent, ...(chosen ? { model: chosen } : {}), ...(trigger !== 'normal' ? { trigger } : {}), ...(chosen === 'auto' ? { escalatedKinds: escalatedKinds(wholeOf(about)?.id) } : {}), prompt: question && question.unsent ? question.text : '', anchor: anchorOf(about), place: about.place, threadId: o.id, blind, retry: known, retryTurnId: known ? retry.id : null, allowRearrange: !o.toWork, ...(horizonHint ? { horizonHint } : {}), ...rearrangeable(about.place) } });
}
/** Hears an answer that is on its way already: asked for in another window, or in this one before it was closed or loaded again.
    own: nobody else hears it. It is shown as it comes, and what it would lay on the page waits in it until you press it. */
function follow(o, own = false) {
  const turn = o.turns.findLast(t => t.status === 'streaming');
  if (turn) {
    if (!turn.startedAt) {
      const parsed = typeof turn.at === 'string' ? Date.parse(turn.at) : NaN;
      turn.startedAt = Number.isFinite(parsed) ? parsed : Date.now();
    }
    hear(o, { turn, name: o.id, url: '/api/answers/' + encodeURIComponent(o.id), follows: true, own });
  }
}
/** An answer comes, word by word. payload: what is asked; without it, it is only listened to. name: what it is stopped by. */
function hear(o, { turn, question = null, before = '', name, url, payload = null, follows = false, own = true }) {
  const { about } = o, agent = turn.by, ctrl = new AbortController();
  o.crux = null;
  const run = o.run = { ctrl, turn };
  coming.add(o);
  draw(o);
  syncComingDock();
  if (open === o && !follows) { o.view.wait(); announce(agentName(agent) + ' is answering.'); }

  const inViewport = (el) => {
    if (!el?.isConnected) return false;
    const r = el.getBoundingClientRect();
    return r.width > 0 && r.height > 0 && r.bottom > 24 && r.top < innerHeight - 24 && r.right > 0 && r.left < innerWidth;
  };
  const notifyDone = () => {
    const action = o.id ? { label: 'Show', run: () => showQuestion(o.id) } : null;
    toast(agentName(agent) + ' answered.', 6000, action, { keepAcrossPlaces: true });
  };
  const ended = (status, error, lays = false) => {
    if (o.run !== run) return;
    o.run = null;
    coming.delete(o);
    syncComingDock();
    Object.assign(turn, { status, error, text: turn.text || (status === 'done' ? '' : before) }); // as the archive keeps it
    const attended = open === o && o.view.attended;
    const visible = o.out || inViewport(o.leaf ? o.leaf.el : o.view.el);
    draw(o);
    if (attended && visible) o.view.focus();
    else if (open === o && !visible && o.view.el.contains(document.activeElement)) {
      const runEl = o.at?.P?.col?.closest?.('.page-run');
      if (runEl) {
        if (runEl.tabIndex < 0) runEl.tabIndex = -1;
        runEl.focus({ preventScroll: true });
      } else {
        document.activeElement.blur();
      }
    }
    // Once, when it is all there: never word by word.
    if (open === o && !lays) announce(status === 'stopped' ? 'Stopped.' : heard());
    const ex = exchanges(o.turns).find(x => x.asked === question);
    const heardFrom = Boolean(ex?.answers.some(t => t !== turn && t.text?.trim())); // by another agent: it stands in the conversation, answered
    if (!unloading && !o.skipDraft && !heardFrom && question?.text?.trim() && ((status === 'failed' && !turn.text.trim()) || (status === 'stopped' && question.unsent && !turn.text.trim()))) {
      const failedAgents = [...new Set((ex?.answers || [turn]).filter(t => t.status === 'failed' && !t.text?.trim() && t.by).map(t => t.by))];
      keepRefused(
        o,
        question.text.trim(),
        status === 'failed'
          ? { agent: turn.by, ...(failedAgents.length > 1 ? { agents: failedAgents } : {}), error: turn.error || '', errorCode: turn.errorCode || null, shut: turn.shut || null, leftOut: turn.leftOut || null, at: turn.at || new Date().toISOString() }
          : null,
      );
    }
    remember(o);
    refresh().catch(e => console.error(e)); // it is in the archive now
    if (open === o) {
      if (status === 'failed' && o.id && turn.unsent) whole(o);
      if (status === 'done' && !o.out && (!inViewport(o.leaf ? o.leaf.el : o.view.el) || goneFrom(o))) notifyDone();
      return;
    } // an answer may be coming in another window
    if (o.at.P && o.at.P.col.isConnected) leave(o); else keepWords(o);
    if (status === 'done') notifyDone();
  };
  const heard = () => { const words = o.view.aloud(turn); return words ? `${agentName(agent)}: ${words}` : `${agentName(agent)} has answered.`; };
  // Letting go of it is not enough: it goes on without a window.
  run.stop = () => {
    if (follows) { stopRun(name).catch(e => draw(o, e.message)); return; }
    ctrl.abort();
    o.stopping = stopRun(name).then(res => {
      if (res?.threadId && !o.id) {
        o.id = res.threadId;
        for (const t of [question, turn]) if (t) delete t.unsent;
        if (question && !o.turns.includes(question)) o.turns.unshift(question);
        if (question && !o.skipDraft) dropAsked(o, question.text.trim());
        if (open === o) draw(o);
        else if (!(open && open.id === o.id) && !o.removed && o.at?.P?.col?.isConnected) leave(o);
      }
    }).catch(e => toast(e.message, 6000));
    letGoBy = performance.now() + 10000; if (o.id) letGo.set(o.id, { id: /^theirs-/.test(turn.id) ? null : turn.id, text: turn.text || before, by: letGoBy }); ended('stopped');
  };
  // A sentence near the caret and words selected by the writer may have the same quote.
  if (payload?.anchor && o.about.chosen) payload.anchor.chosen = true;
  askServer(url, payload, {
    ctrl, otherwise: 'delta', letGoBy,
    onFail: (message, said) => {
      if (follows && !said?.turn) { // over before it could be heard: the archive has it, or will in a moment
        if (o.run === run) { o.run = null; coming.delete(o); o.later = setTimeout(() => { if (open === o && !o.run) whole(o); }, 700); }
        return;
      }
      turn.shut = said?.private || null;
      turn.leftOut = said?.leftOut || null;
      turn.errorCode = said?.code || null;
      ended(said?.code === 'stopped' ? 'stopped' : 'failed', message);
    },
    unfinished: () => ended(turn.text.trim() ? 'stopped' : 'failed'),
    onEvent(kind, data) {
      const wasUnsent = Boolean(question?.unsent);
      for (const t of [question, turn]) if (t) delete t.unsent;
      if (wasUnsent && !o.skipDraft) dropAsked(o, question.text.trim());
      if (wasUnsent || kind === 'delta' || kind === 'done') o.refusedDraft = '';
      if (kind === 'started' && data) { o.id = data.threadId || o.id; if (o.at?.item && o.id) o.at.item.summons = o.id; turn.id = data.turnId || turn.id; if (data.text) { turn.text = data.text; o.view.more(turn); } return false; }
      if (kind === 'done') {
        const s = (data && (data.thread || data.summon)) || (data && typeof data === 'object' ? data : {});
        o.id = s.id || o.id;
        if (Array.isArray(s.turns) && s.turns.length) { o.turns = amongRefused(o, s.turns); o.crux = s.crux || null; turn = s.turns.find(t => data.turn && t.id === data.turn.id) || s.turns.at(-1); }
        else turn.text = turn.text || answerOf(s);
        const asked = Array.isArray(data && data.do) ? data.do : [];
        if (asked.length) turn.directives = asked;
        if (data?.route) turn.route = data.route;
        if (data?.knows && !turn.knows) turn.knows = data.knows;
        if (turn.forgot && own) hand.forgot(handName(turn.by), turn.forgot);
        if (o.id && (s.id || Array.isArray(s.turns))) putSummons(o.id, summaryOf(o, s));
        const lays = asked.length > 0 && open === o && !follows; // else it waits in the answer until you press it
        ended(turn.text.trim() || asked.length ? 'done' : 'failed', 'The answer was empty.', lays);
        if (lays) inOneBreath(heard(), () => lay(o, turn));
        return true;
      }
      const text = typeof data === 'string' ? data : data && (data.text || data.delta);
      if (kind === 'delta' && typeof text === 'string' && text) { turn.text += text; o.view.more(turn); }
      return false;
    },
  });
}
function stop(o) {
  if (o.run) o.run.stop();
  else if (o.id && isComing(o)) api('POST', '/api/conversations/' + encodeURIComponent(o.id) + '/stop').catch(e => draw(o, e.message)); // asked for in another window
}
const isComing = o => o.turns.some(t => t.status === 'streaming');
/** What an agent may rearrange from here. In the Graph a question is about what you chose, so the drawing stays as it is. */
const rearrangeable = place => ({ state: arrangeState(place === 'graph' ? 'library' : place).state });
/** Carries out what came with an answer, signed by whoever gave it. */
async function lay(o, t) {
  const agent = handName(t.by);
  const did = await travel(() => hand.direct(t.directives.map(d => ({ agent, verb: d.verb, target: d.target || {}, params: d.params || {}, reason: d.reason || d.why || '' }))));
  if (did.some(r => r.status === 'applied')) return;
  await new Promise(done => requestAnimationFrame(() => requestAnimationFrame(done))); // the page was drawn again, and the dialogue with it
  if (open === o) draw(o, (did[0] && did[0].why) || 'That could not be done.');
}

// ---------- opened out ----------
let sides = null; // what draws them: it comes when you first ask
const openedOut = () => import('./mind/open-out.js').then(m => { sides = m; });
let dlOutMain = null;
function syncDlOut() {
  const main = document.getElementById('main');
  const has = Boolean(main?.querySelector(':scope > .dl-out'));
  if (dlOutMain && dlOutMain !== main) dlOutMain.classList.remove('has-dl-out');
  dlOutMain = has ? main : null;
  main?.classList.toggle('has-dl-out', has);
  document.documentElement.classList.toggle('has-dl-out', has);
}
/** The dialogue on the left and what it is about on the right; or two answers that differ, as two leaves. */
async function openOut(o, show = true) {
  const now = o.unfolding = {}; // going back meanwhile, or opening it again, is what counts
  if (show && !sides) try { await openedOut(); } catch { toast('That did not open. Try again.'); return; }
  if (open !== o || o.unfolding !== now) return;
  if (o.out) { o.out.remove(); o.out = null; syncDlOut(); }
  o.out = null;
  if (!show) { stand(o); draw(o); o.view.focus(); return; }
  if (o.leaf) { o.leaf.destroy(); o.leaf = null; }
  o.out = twoOf(o) ? sides.apart(o) : sides.beside(o);
  if (o.dockOverlay) { o.dockOverlay.destroy(); o.dockOverlay = null; }
  if (o.marginOverlay) { o.marginOverlay.destroy(); o.marginOverlay = null; }
  if (o.watchWide) { o.watchWide.disconnect(); o.watchWide = null; }
  if (o.at.dock) { o.at.dock.remove(); o.at.dock = null; }
  const margin = o.at.P ? o.at.P.items.left : [], mine = margin.indexOf(o.at.item);
  if (mine >= 0) margin.splice(mine, 1); // or the margin takes it back when it is laid out again
  const mainEl = document.getElementById('main');
  mainEl.append(o.out);
  syncDlOut();
  draw(o);
  o.view.focus();
}

// ---------- in the margin, and back again ----------
const firstWords = (text, n) => lead(plainLine(text, { ellipsis: false }), n).lead;
/** A conversation as it stands in the margin: the first words of its last answer, and what was asked. */
export function glossOf(s, onOpen = null) {
  if (s.two) return glossOfTwo(s);
  const last = exchanges(turnsOf(s)).at(-1), t = last.answers.find(x => x.text) || last.answers[0];
  const by = t ? t.by : s.agent;
  const text = String((t && t.text) || '').trim(), plainText = plainLine(text, { ellipsis: false }), short = firstWords(text, 36), off = ['stopped', 'failed'].includes(t?.status), now = t?.status === 'streaming';
  const stateLabel = now ? 'Answering' : !off ? '' : t.status === 'stopped' ? 'Stopped' : !text ? 'No answer' : 'Broke off';
  const askedText = plainLine(last.asked?.text || s.prompt || '', { maxWords: 28, maxChars: 180 });
  const el = agentGloss(by, { kind: stateLabel, asked: last.asked ? h('span', { class: 'mk-asked' }, plainLine(last.asked.text, { maxWords: 24, maxChars: 160 })) : null, text: short, html: inlineMarkdownHtml(text, { maxWords: 36 }) });
  if (stateLabel) {
    el.dataset.state = stateLabel.toLowerCase();
    el.append(h('span', { class: 'gloss-state label' }, stateLabel));
  }
  const openIt = () => (onOpen ? onOpen(el) : openThread(s, el));
  const alwaysRest = plainText.length > short.length + 1 || turnsOf(s).length > 2;
  const baseLabel = alwaysRest ? 'Read the rest' : off || now ? 'Open' : 'Reply';
  const toggle = h('button', { type: 'button', class: 'gloss-toggle', title: askedText || `Open ${agentName(by)}’s answer`, 'aria-expanded': 'false', onclick: openIt }, baseLabel);
  toggle._baseLabel = baseLabel;
  toggle._alwaysRest = alwaysRest;
  el.append(toggle);
  el.addEventListener('click', (e) => {
    if (e.target.closest('button, a')) return;
    const sel = getSelection();
    if (sel && !sel.isCollapsed && el.contains(sel.anchorNode)) return;
    e.stopPropagation();
    openIt();
  });
  el.addEventListener('keydown', (e) => {
    if (e.target !== el || !['Enter', ' '].includes(e.key)) return;
    e.preventDefault();
    e.stopPropagation();
    openIt();
  });
  el.says = said(...turnsOf(s).flatMap(x => [x.by, x.text, x.status === 'streaming' ? '…' : '']));
  return el;
}

let comingDock = null;
function removeComingDock() {
  if (comingDock) { comingDock.remove(); comingDock = null; }
}
function liveDockComing(about) {
  for (const o of [...coming].reverse()) {
    if (o === open || o.at?.P || !o.run) continue;
    if (about?.place && o.about.place !== about.place) continue;
    const a = anchorOf(o.about);
    if (about?.ref) {
      if (o.about.ref === about.ref) return o;
      continue;
    }
    if (isHere({ place: o.about.place, anchor: a })) return o;
  }
  return null;
}
function streamingSummonHere(about) {
  const list = Array.isArray(A?.summons) ? A.summons : [];
  for (let i = list.length - 1; i >= 0; i--) {
    const s = list[i];
    if (!s || !s.id || s.id === open?.id) continue;
    if ([...coming].some(o => o.id === s.id)) continue;
    const a = s.anchor || {};
    if (!a.ref || a.textId) continue;
    if (about?.ref ? a.ref !== about.ref : !isHere({ place: state.route.surface, anchor: a })) continue;
    if (turnsOf(s).some(t => t.status === 'streaming')) return s;
  }
  return null;
}
function reopenComing(o) {
  if (!coming.has(o) && !o.run) return null;
  if (open === o) { o.view.focus(); return o; }
  closeAsk();
  removeComingDock();
  o.hash = whereOf(o.about);
  o.from = cameFrom();
  show(o);
  o.view.focus();
  return o;
}
/** On places without a margin (such as a note), a running question closed with × or Escape stays in sight at the edge until it finishes. */
function syncComingDock() {
  const main = document.getElementById('main');
  if (!main) return;
  if (open && (!open.at?.P || open.out)) { removeComingDock(); return; }
  const liveHere = [...coming].filter(o => o !== open && !o.at?.P && o.run && isHere({ place: o.about.place, anchor: anchorOf(o.about) }));
  const otherHere = [];
  const list = Array.isArray(A?.summons) ? A.summons : [];
  for (const s of list) {
    if (!s || !s.id || s.id === open?.id) continue;
    if ([...coming].some(o => o.id === s.id)) continue;
    const a = s.anchor || {};
    if (!a.ref || a.textId) continue;
    if (!isHere({ place: state.route.surface, anchor: a })) continue;
    if (turnsOf(s).some(t => t.status === 'streaming')) otherHere.push(s);
  }
  if (!liveHere.length && !otherHere.length) { removeComingDock(); return; }
  const cards = [
    ...liveHere.map(o => glossOf({ id: o.id, agent: o.view.agent || lastOf(o)?.by, turns: o.turns, crux: o.crux, anchor: anchorOf(o.about) }, () => reopenComing(o))),
    ...otherHere.map(s => glossOf(s)),
  ];
  if (!comingDock) {
    comingDock = h('div', { class: 'dl-coming', role: 'region', 'aria-label': 'Answering' });
  }
  comingDock.replaceChildren(...cards);
  if (!comingDock.isConnected) main.append(comingDock);
}
on('archive:changed', syncComingDock);
/** Two answers have a page of their own. Here stands where they disagree first, or only what was asked: never one of them as if it were the answer. */
function glossOfTwo(s) {
  const at = s.parting;
  const cleanPrompt = plainLine(s.prompt, { maxWords: 28, maxChars: 180 });
  const names = h('div', { class: 'who label' }, ...(at ? [h('b', { class: 'mk-name', 'data-agent': at.by }, agentName(at.by)), ` · ${agentName(at.against)} disagrees`] : s.two.flatMap((a, i) => [i ? ' · ' : '', h('b', { class: 'mk-name', 'data-agent': a }, agentName(a))])));
  return h('div', { class: 'gloss mk-agent' + (cleanPrompt ? ' has-q' : ''), 'data-agent': at ? at.by : s.two[0], 'data-two': s.id },
    cleanPrompt ? h('div', { class: 'gq' }, h('span', { class: 'mk-asked' }, cleanPrompt)) : null,
    names,
    at ? h('div', { class: 'gx', html: inlineMarkdownHtml(at.text, { maxWords: 36 }) }) : null,
    h('a', { class: 'gloss-toggle', href: '#two/' + s.id }, s.two.length > 2 ? 'Read all three' : 'Read both'));
}
/** The same with all that the archive has of it now: null if it is gone, nothing while it is being answered. */
async function wholeGloss(id) {
  try {
    const { conversation: c } = await api('GET', '/api/conversations/' + encodeURIComponent(id));
    return c.turns.some(t => t.status === 'streaming') ? undefined : { el: glossOf(c), agent: c.agent };
  } catch (e) { if (e.status === 404) return null; throw e; }
}
/** Opens a conversation again beside what it was about. */
function openThread(s, el, { quietly = false } = {}) {
  if (s.two) { go('#two/' + s.id); return null; }
  if (open && open.id === s.id && open.leaf && el?.classList.contains('is-sign-open')) {
    closeAsk();
    return null;
  }
  const P = pageAt(el) || marginPage(), item = P && P.items.left.find(i => i.el === el);
  closeAsk();
  const a = s.anchor || {}, listed = A.get(s.id), known = item && item.anchor && item.anchor.closest('[data-block]');
  // Closed a moment ago, it is what you saw: the archive may not have been read again since.
  const saved = (s.turns?.length && !isComing(s) && s) || listed || s;
  const blockId = known ? known.dataset.block : a.block || a.ref, quote = a.quote || (saved.anchor || {}).quote || '';
  const block = P && blockOf(P, blockId, { textId: a.textId || (saved.anchor || {}).textId, quote });
  if (item) { item.summons = s.id; if (item.anchor && item.anchor.matches('.asked')) unmark(item.anchor); }
  const from = Number.isInteger(item?.start) ? item.start : Number.isInteger(a.start) ? a.start : Number.isInteger(saved.anchor?.start) ? saved.anchor.start : undefined, about = { P: block ? P : null, block, blockId, blockRefs: a.blockRefs || saved.anchor?.blockRefs, quote, chosen: !!(a.chosen || saved.anchor?.chosen), from, range: wordsIn(P, block, { quote, from }), textId: a.textId || lastText(state.route.surface), place: state.route.surface,
    ref: a.ref, refs: a.refs, title: block ? '' : [a.ref, ...(a.refs || [])].filter(ref => A.get(ref) || /^t-.+:/.test(ref || '')).map(A.label).join(', ') };
  const live = [...coming].find(o => o.id === s.id); // its answer is still coming: it goes on where it was
  if (block && P?.flow?.reveal) {
    const anchorProbe = about.range || block;
    const turnedOut = Boolean(P.flow.type?.turned && P.flow.active === P && !inSight(piecesOf({}, block), P).length);
    const br = block.getBoundingClientRect();
    const scrolledOut = !P.flow.type?.turned && (br.bottom < 24 || br.top > innerHeight - 24);
    if (turnedOut || scrolledOut) P.flow.reveal(P, anchorProbe, { automatic: true });
  }
  if (live) { uncover(about); show(Object.assign(live, { about, hash: whereOf(about), from: cameFrom() })); }
  const o = live || begin(about, { id: s.id, turns: turnsOf(saved).map(t => ({ ...t })), crux: saved.crux || null, keptNote: saved.keptNote || listed?.keptNote || null });
  o.own = !!el?.contains(o.from); // opened from its few words in the margin: once it is closed they stand there anew
  findWho(o);
  // Brought to you while it is being said, it has the keyboard as when you asked, but is never taken from where you write.
  const d = loadDraftInto(o);
  if (d) o.view.words = d;
  if (!quietly || (isComing(o) && !document.activeElement?.matches('input, textarea, [contenteditable=true]'))) o.view.focus();
  if (!live && (!saved.turns || saved !== listed || o.keptNote)) whole(o); // it may have gone on somewhere else, or its note may have changed
  return o;
}
/** The conversation as it is kept: which answer was broken off, and what divides two of them. */
async function whole(o, times = 10) {
  clearTimeout(o.later);
  const later = (ms, left) => { o.later = setTimeout(() => { if (open === o && !o.run) whole(o, left); }, ms); };
  const why = t => (t.status === 'failed' && t.error) || '', seen = x => JSON.stringify([x.turns.map(t => [t.by, t.text, t.status, why(t), t.directives || [], t.kept || [], t.forgot || [], t.skills || [], t.knows?.summary || '']), x.crux || null, x.keptNote || null]), had = seen(o);
  try {
    const { conversation: c } = await api('GET', '/api/conversations/' + encodeURIComponent(o.id));
    if (o.run || o.id !== c.id || seen(o) !== had) return; // you have gone on with it here meanwhile
    if (c.anchor?.chosen && !o.about.chosen) o.about.chosen = true;
    // An answer you have just stopped may still be ending there: it is stopped, with the words you saw. One asked for in another window comes by and by.
    const again = isComing(c), mine = letGo.get(c.id);
    if (!again && o.turns.some(t => t.unsent)) return; // what was refused stands here with its reason, to be tried again
    const mended = mine && performance.now() < mine.by && c.turns.find(t => t.status === 'streaming' && (!mine.id || t.id === mine.id));
    if (mended) Object.assign(mended, { text: mine.text, status: 'stopped' });
    if (seen(c) !== had) { // else it stands as you left it, and its buttons are about these very turns
      const words = takeBack(o);
      o.turns = c.turns; o.crux = c.crux; o.keptNote = c.keptNote || null;
      if (open === o) draw(o);
      if (words) o.view.words = [words, o.view.words.trim()].filter(Boolean).join('\n');
    }
    if (again && mended) later(700);
    else if (again && open === o) { const own = alone.delete(o.id); follow(o, own); }
  } catch (e) { // what the list had of it is there
    console.error(e);
    if (e.status !== 404 && (times || isComing(o))) later(2000, Math.max(0, times - 1));
  }
}

function stampMs(v) {
  if (typeof v !== 'string') return -Infinity;
  const t = v.trim();
  if (!t) return -Infinity;
  const ms = t.includes('T') ? Date.parse(t) : Date.parse(t + 'T00:00:00.000Z');
  return Number.isFinite(ms) ? ms : -Infinity;
}
function answerStamp(s) {
  if (!s) return '';
  if (typeof s.answeredAt === 'string' && s.answeredAt.trim()) return s.answeredAt.trim();
  let best = '', bestMs = -Infinity;
  const take = v => {
    if (typeof v !== 'string') return;
    const t = v.trim();
    if (!t) return;
    const ms = stampMs(t);
    if (ms > bestMs || (ms === bestMs && t > best)) { bestMs = ms; best = t; }
  };
  if (Array.isArray(s.turns)) {
    for (const t of s.turns) {
      if (!t || t.by === 'you' || t.status === 'failed' || t.status === 'streaming') continue;
      if (t.text || (Array.isArray(t.claims) && t.claims.length)) take(t.at || t.date);
    }
  }
  if (!best && Array.isArray(s.followups)) {
    for (const f of s.followups) {
      if (f && f.who !== 'you' && typeof f.text === 'string' && f.text.trim()) take(f.at || f.date);
    }
  }
  if (!best) take(s.updatedAt || s.createdAt || s.date);
  return best;
}
function latestTextOf(s) {
  if (Array.isArray(s.turns)) {
    const last = [...s.turns].reverse().find(t => t && t.by !== 'you' && t.status !== 'failed' && t.status !== 'streaming' && t.text);
    if (last?.text) return last.text;
  }
  if (Array.isArray(s.followups)) {
    const last = [...s.followups].reverse().find(f => f && f.who !== 'you' && typeof f.text === 'string' && f.text.trim());
    if (last?.text) return last.text;
  }
  return answerOf(s);
}
function latestAgentOf(s) {
  if (s.two) return null;
  if (Array.isArray(s.followups)) {
    const last = [...s.followups].reverse().find(f => f && f.who !== 'you' && typeof f.text === 'string' && f.text.trim());
    if (last?.who) return last.who;
  }
  return s.agent;
}

/** Corpus-shaped summary of a server-saved conversation (no turns, so reopen still checks live state via whole()). */
function summaryOf(o, s) {
  const { about } = o, existing = A.get(o.id) || {};
  const turns = Array.isArray(s.turns) && s.turns.length ? s.turns : o.turns;
  const firstYou = turns.find(t => t.by === 'you');
  const firstAgent = turns.find(t => t.by !== 'you' && t.text) || turns.find(t => t.by !== 'you');
  const anchor = s.anchor || existing.anchor || (about.P
    ? anchorOf(about)
    : about.refs ? { refs: about.refs } : about.ref ? { ref: about.ref } : {});
  const residue = s.residue || existing.residue || { gloss: '', crossrefs: [], memory: [] };
  const followups = Array.isArray(s.followups) ? s.followups : turns.slice(2).map(t => ({ who: t.by, text: t.text, ...(t.at ? { at: t.at } : {}) }));
  const response = Array.isArray(s.response) ? s.response : (firstAgent && firstAgent.text ? firstAgent.text.split(/\n{2,}/) : (existing.response || []));
  const answeredAt = answerStamp(s) || answerStamp({ turns }) || new Date().toISOString();
  return {
    ...existing,
    id: o.id,
    agent: s.agent || (firstAgent && firstAgent.by) || existing.agent || o.view.agent,
    date: s.date || existing.date || new Date().toLocaleDateString('sv'),
    answeredAt,
    anchor,
    prompt: typeof s.prompt === 'string' ? s.prompt : (firstYou ? firstYou.text : (existing.prompt || '')),
    response,
    followups,
    residue,
    crux: s.crux !== undefined ? s.crux : (o.crux || null),
    keptNote: s.keptNote !== undefined ? s.keptNote : (o.keptNote !== undefined ? o.keptNote : (existing.keptNote || null)),
    broke: undefined,
  };
}

function remember(o) {
  const last = [...o.turns].reverse().find(t => t.by !== 'you' && t.text), { hash } = state.route, { about } = o;
  if (!last || !last.text) return;
  const saved = o.id && A.get(o.id);
  const answeredAt = last.at || last.date || saved?.answeredAt || new Date().toISOString();
  store.set('lastAnswer', { id: o.id, agent: last.by, prompt: o.turns.find(t => !t.unsent)?.text || '', gloss: firstWords(last.text, 28), text: last.text, quote: about.quote, target: about.blockId, textId: about.textId, place: about.place, answeredAt,
    hash: about.P ? '#' + about.place + '/' + about.textId : open === o ? hash.split('?')[0] : '#' + about.place });
}
/** The conversation answered last, across replies in this window and answers synced from another computer. */
export function latestSavedAnswer() {
  const list = Array.isArray(A?.summons) ? A.summons : [];
  const tailNum = id => Number(/(\d+)$/.exec(String(id || ''))?.[1] ?? -1);
  const strictlyAfter = (aStamp, bStamp) => {
    const ma = stampMs(aStamp), mb = stampMs(bStamp);
    return ma !== mb ? ma > mb : aStamp > bStamp;
  };
  const newerThan = (aStamp, aId, bStamp, bId) => {
    if (!bId) return true;
    const ma = stampMs(aStamp), mb = stampMs(bStamp);
    if (ma !== mb) return ma > mb;
    if (aStamp !== bStamp) return aStamp > bStamp;
    const na = tailNum(aId), nb = tailNum(bId);
    if (na !== nb) return na > nb;
    return String(aId || '') > String(bId || '');
  };
  let best = null, bestStamp = '';
  for (const s of list) {
    if (!s || !s.id) continue;
    const hasBody = (Array.isArray(s.response) ? s.response.some(Boolean) : Boolean(s.response))
      || (Array.isArray(s.turns) && s.turns.some(t => t.by !== 'you' && t.text))
      || Boolean(s.two);
    if (!hasBody) continue;
    const st = answerStamp(s);
    if (newerThan(st, s.id, bestStamp, best?.id)) { best = s; bestStamp = st; }
  }
  const last = store.get('lastAnswer', null);
  const localSaved = last && last.id ? A.get(last.id) : null;
  if (localSaved) {
    const savedStamp = answerStamp(localSaved);
    const localStamp = last.answeredAt && strictlyAfter(last.answeredAt, savedStamp) ? last.answeredAt : (savedStamp || last.answeredAt || '');
    if (!best || best.id === localSaved.id || !strictlyAfter(bestStamp, localStamp)) {
      if (last.answeredAt && strictlyAfter(savedStamp, last.answeredAt)) {
        const text = latestTextOf(localSaved);
        return {
          ...last,
          agent: latestAgentOf(localSaved) || last.agent,
          two: localSaved.two || null,
          gloss: text ? firstWords(text, 28) : (last.gloss || localSaved.prompt || ''),
          text,
          answeredAt: savedStamp,
          saved: localSaved,
        };
      }
      return { ...last, gloss: last.gloss ? plainLine(last.gloss, { maxWords: 28, maxChars: 160 }) : plainLine(localSaved.prompt || '', { maxWords: 28, maxChars: 160 }), answeredAt: localStamp, saved: localSaved };
    }
  }
  if (!best) return null;
  const text = latestTextOf(best);
  return {
    id: best.id,
    agent: latestAgentOf(best),
    two: best.two || null,
    prompt: best.prompt || '',
    gloss: text ? firstWords(text, 28) : (best.prompt || ''),
    text,
    answeredAt: bestStamp,
    saved: best,
  };
}
/** Opens the last conversation again, beside the words it was about if they can be found. */
export async function showLastAnswer() {
  const last = latestSavedAnswer();
  if (!last?.saved) return;
  if (open && !open.turns.length) closeAsk();
  if (last.saved.two) { go('#two/' + last.id); return; }
  if (last.hash) {
    await openAt(
      last.hash + (last.target && last.hash.startsWith('#reader') ? '?at=' + last.target : ''),
      { ...last.saved, anchor: { ...last.saved.anchor, block: last.target || (last.saved.anchor || {}).block } },
    );
    return;
  }
  await showQuestion(last.id);
}
/** Opens a kept question again on the already-open Reader page (no navigation). */
export function openQuestionHere(saved) {
  if (!saved) return null;
  return openThread(saved, null);
}
/** Opens a kept question again: beside what it was about, or where you are if that has no page of its own. */
export async function showQuestion(id) {
  if (open && open.id === id && open.about?.block?.isConnected) {
    const P = open.about.P, target = open.mark || open.about.block;
    if (P?.flow?.reveal) P.flow.reveal(P, target, { automatic: true });
    else target.scrollIntoView({ block: 'center', behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' });
    if (open.leaf) open.leaf.place({ refit: true });
    open.view.focus();
    return;
  }
  const saved = A.get(id), { ref, textId, block } = (saved || {}).anchor || {};
  if (!saved) return;
  let target;
  if (A.typeOf(textId) === 'chapter') {
    target = hrefFor(textId);
  } else {
    const bookCh = (textId && (A.typeOf(textId) === 'text' || /^t-/.test(textId)) ? textId : null)
      || (block && /^t-.+:/.test(block) ? block.split(':')[0] : null)
      || (ref && /^t-.+:/.test(ref) ? ref.split(':')[0] : null);
    const atBlock = bookCh
      ? (block && block.startsWith(bookCh + ':') ? block : ref && ref.startsWith(bookCh + ':') ? ref : null)
      : null;
    const chWork = bookCh ? (A.get(bookCh)?.workId || null) : null;
    if (bookCh && state.route.surface === 'reader' && state.place?.jumpTo && state.place.work && chWork === state.place.work) {
      const moved = await state.place.jumpTo({
        textId: bookCh,
        block: atBlock,
        ...(Number.isInteger(saved.anchor?.start) ? { start: saved.anchor.start } : {}),
      });
      if (moved) {
        if (saved.kind === 'explain' && state.place.explainSaved) state.place.explainSaved(saved);
        else openThread(saved, null);
        return;
      }
    }
    target = bookCh
      ? `#reader/${bookCh}${atBlock ? '?at=' + atBlock : ''}`
      : (A.typeOf(ref) === 'work' ? '#library/' + ref : ref && hrefFor(ref));
  }
  await openAt(target || state.route.hash, saved);
}
async function openAt(hash, saved) {
  const moved = state.route.hash !== hash;
  if (moved) go(hash);
  if (state.place.arriving) { // the chapter's words are still coming, and the page is drawn again when they are here
    const { route } = state;
    await state.place.arriving;
    if (state.route !== route) return; // you have gone elsewhere
  } else if (moved) {
    const { route } = state;
    await new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r)));
    if (state.route !== route) return;
  }
  if (saved.kind === 'explain' && state.place.explainSaved) {
    state.place.explainSaved(saved);
    return;
  }
  openThread(saved, null);
}

// ---------- what went on while no window was here ----------
let left = []; // conversations whose answers were finished, or go on, since the window that asked closed: each opens where it was asked, once you are there
const alone = new Set(); // of these, the ones nobody else hears
/** At the start: answers that went on without a window are where they were asked, whole or still being said, and so is a morning page. */
export async function takeUp() {
  const { conversations, morning } = await api('POST', '/api/answers/left');
  if (morning) takeUpMorning(morning);
  for (const id of conversations) alone.add(id);
  left = (await Promise.all(conversations.map(id => api('GET', '/api/conversations/' + encodeURIComponent(id)).then(got => got.conversation, () => null)))).filter(Boolean);
  await openLeft();
}
async function openLeft() {
  const { route } = state;
  await state.place?.arriving;
  if (open || arrangeOpen() || state.route !== route) return;
  const c = left.findLast(isHere);
  if (!c) return;
  left = left.filter(x => x !== c);
  const o = openThread(c, null, { quietly: true });
  if (o && !isComing(o)) remember(o);
}
/** Whether you are where this was asked. */
function isHere({ place, anchor }) {
  const { surface, arg } = state.route, { textId, block, ref } = anchor || {};
  if (surface !== place) return false;
  if (textId) { const P = state.place?.pageOf?.(textId) || marginPage(); return !!(P && blockOf(P, block, anchor)); }
  // Without a margin it belongs to the place; a thing or a note that has the page to itself must be the one it was about.
  const its = arg?.startsWith('n/') ? 'note:' + arg.slice(2).split('/').map(decodePart).join('/') : A.get(arg) ? arg : null;
  if (ref?.startsWith('note:')) return its === ref;
  return !its || its === ref;
}
