// "Look now", one book or folder you chose, and the look nobody asked for: they begin with one of your
// own passages or marks and look for what bears on it (look.mjs). What stays with the pairs of index.mjs:
// - two books, folders or passages chosen by you: "between these";
// - a look you asked for where you have written and marked nothing yet. Unasked, that costs nothing.

import path from 'node:path';
import { loadArchive } from '../archive.mjs';
import { broadcastArchiveChange } from '../events.mjs';
import { todayIso } from '../fs-atomic.mjs';
import { sameName } from '../notes/same-name.mjs';
import { DAYS } from './candidates.mjs';
import { NOT_ASKED, isBroadContainerRef, lookForDiscovery, withLook } from './index.mjs';
import { assertIsolatedJudgeAgent, checkRefsPrivacy, normalizeAgentId } from './judge.mjs';
import { buildLearningProfile } from './learning.mjs';
import { SIGNAL, chooseStarts, findStart, lookFromStart, readIdeas, startKey } from './look.mjs';
import { AT_ONCE, CALLS } from './reads.mjs';
import { getDiscoverySettings, recordJudgedPair, saveDiscovery } from './store.mjs';

const underWay = new Set(); // passages being looked from now, so that two looks at once don't begin alike

/** Which passages lie in a book, a chapter, a draft, a folder of notes or your days. */
function within(ref) {
  if (ref.startsWith('ms-')) return (p) => p.manuscriptId === ref;
  if (ref.startsWith('w-')) return (p) => p.workId === ref || p.sourceWorkId === ref;
  if (ref.startsWith('t-')) return (p) => p.textId === ref;
  if (ref === DAYS) return (p) => p.kind === 'memory' && p.provenance === 'human';
  if (!ref.startsWith('note-folder:')) return null;
  const folder = sameName(ref.slice('note-folder:'.length).replace(/^\.?\/*|\/+$/g, ''));
  return (p) => p.kind === 'linked-note' && (!folder || sameName(p.relPath).startsWith(`${folder}/`));
}

const sideOf = (p) => ({
  ref: p.ref,
  workTitle: p.title,
  ...(p.folder !== undefined ? { folder: p.folder } : {}),
  author: p.author,
  quote: p.text,
  start: p.charOffset,
  end: p.charOffset + p.text.length,
});

/** The same options and answers as `lookForDiscovery`; `unasked` when nobody pressed anything. */
export async function lookForOne(archiveDir, options = {}) {
  const { between = null, about = null, maxAttempts = CALLS.asked, unasked = false, onLooking = null, signal = null, runner = null, date = todayIso() } = options;
  const settings = await getDiscoverySettings(archiveDir, { date });
  const agent = normalizeAgentId(options.agent || settings.agent || 'claude');
  // Nothing goes to an agent you haven't said yes to, asked or unasked, alone or in pairs. Read again before every call.
  const mayAsk = (now) => !now.asks && now.agent === agent;
  const shouldContinue = async () => {
    if (!mayAsk(await getDiscoverySettings(archiveDir, { date }))) return { ok: false, reason: NOT_ASKED };
    return typeof options.shouldContinue === 'function' ? options.shouldContinue() : true;
  };
  if (agent && settings.mode !== 'off' && !mayAsk(settings)) return { status: 'none', asks: true, reason: NOT_ASKED, attempts: 0 };
  const inPairs = () => lookForDiscovery(archiveDir, { ...options, shouldContinue });
  if (Array.isArray(between) && between.length === 2) return inPairs();
  const from = (between?.[0] || about || '').trim() || null;
  const inside = from && isBroadContainerRef(from) ? within(from) : null;
  if (from && isBroadContainerRef(from) && !inside) return inPairs();

  // Turned off, used up, private, or no such agent: said there, without a call.
  if (!agent || settings.mode === 'off' || settings.usedToday >= settings.ceiling) return inPairs();
  if (from && !(await checkRefsPrivacy(archiveDir, [{ ref: from }])).allowed) return inPairs();
  if (typeof runner !== 'function') assertIsolatedJudgeAgent(agent);

  const archive = options.archive || await loadArchive(archiveDir);
  const most = Math.max(1, Number(maxAttempts) || CALLS.asked);
  const root = path.resolve(archiveDir);
  let attempts = 0;
  let began = 0;
  let reason = 'Nothing new to begin with.';

  const looked = await withLook(archiveDir, signal, async (now) => {
    const stop = (more) => ({ status: 'none', attempts, ...more });
    while (attempts < most) {
      if (now.signal.aborted) return stop({ aborted: true, ...(now.reason() ? { modeOff: true } : {}), reason: now.reason() || 'Search was cancelled.' });
      const starts = from && !inside
        ? [await findStart(archiveDir, from)].filter(Boolean)
        : await chooseStarts(archiveDir, { count: unasked ? AT_ONCE.unasked : AT_ONCE.asked, date, inside, skip: (key) => underWay.has(`${root}\0${key}`) });
      if (!starts.length) break;
      const [start] = starts;
      const marks = starts.map((p) => `${root}\0${startKey(p)}`);
      if (marks.some((m) => underWay.has(m))) {
        // Another look chose it at the same moment: this one chooses again, unless you pointed at it.
        if (from && !inside) return stop({ reason: 'That passage is being looked from already.' });
        continue;
      }
      for (const m of marks) underWay.add(m);
      const before = attempts;
      began += 1;
      try {
        // Asked before every call: nothing goes on after Off, the last call of the day, or your first key.
        const gate = async (calls) => {
          attempts = before + calls;
          const live = await getDiscoverySettings(archiveDir, { date });
          if (live.mode === 'off') return { modeOff: true, reason: 'Discoveries were turned off.' };
          const go = await shouldContinue();
          if (go === false || go?.ok === false) return { paused: true, reason: go?.reason || 'Discovery check paused.' };
          if (attempts >= most) return { enough: true };
          if (typeof onLooking === 'function') await onLooking({ left: sideOf(start), right: null, signal: SIGNAL, attempt: attempts + 1, total: most });
          return null;
        };
        if (starts.length > 1) {
          const read = await readIdeas(archiveDir, starts, { agent, runner, signal: now.signal, date, gate });
          attempts = before + read.calls;
          if (read.modeOff || read.paused || read.ceilingReached) return stop(read);
          if (read.enough) break;
          reason = read.reason || 'None of what your agent read holds an idea to look for.';
          continue;
        }
        const profile = await buildLearningProfile(archiveDir, { archive, includeTasteDigest: false });
        const res = await lookFromStart(archiveDir, archive, start, { agent, runner, signal: now.signal, date, profile, gate });
        attempts = before + res.calls;
        if (now.signal.aborted) return stop({ aborted: true, ...(now.reason() ? { modeOff: true } : {}), reason: now.reason() || 'Search was cancelled.' });
        if (res.status === 'found') {
          const saved = await saveDiscovery(archiveDir, res.discovery);
          const [a, b] = res.discovery.nodes;
          await recordJudgedPair(archiveDir, { pairKey: res.discovery.pairKey, refA: a.ref, refB: b.ref, signal: SIGNAL, accepted: true, discoveryId: saved.id, agent, date });
          broadcastArchiveChange(archiveDir, [{ kind: 'discovery', action: 'add', id: saved.id }]);
          return { status: 'found', discovery: saved, attempts };
        }
        if (res.modeOff || res.paused || res.ceilingReached) return stop(res);
        if (res.enough) break;
        reason = res.reason;
      } catch (err) {
        if (now.reason() && err?.aborted) return stop({ aborted: true, modeOff: true, reason: now.reason() });
        throw err;
      } finally {
        for (const m of marks) underWay.delete(m);
      }
      if (from && !inside) break;
    }
    return null;
  });
  if (looked) return looked;
  if (!began && !unasked) return inPairs();
  return { status: 'none', reason, attempts };
}
