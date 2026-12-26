// High-level connections orchestrator combining local candidates, privacy filtering,
// verdict learning, daily usage ceiling enforcement, real-agent judgement, and storage.

import path from 'node:path';
import { loadArchive } from '../archive.mjs';
import { broadcastArchiveChange } from '../events.mjs';
import { todayIso } from '../fs-atomic.mjs';
import { DAYS, buildCandidateBetween, buildCandidatesBetween, generateCandidates, isStrongLocalCandidate } from './candidates.mjs';
import {
  areTwoNotesDirectlyLinkedSync,
  isLinkedNoteFolderRef,
  isLinkedNoteRef,
} from './linked-notes.mjs';
import {
  UNREADABLE,
  answerContestedDiscovery,
  assertIsolatedContestAgent,
  assertIsolatedJudgeAgent,
  buildPrivacyChecker,
  checkRefsPrivacy,
  discoveryPrivacyCheckItems,
  isAgentsTrouble,
  judgeCandidate,
  normalizeAgentId,
  verifyDiscoveryNodesInArchive,
} from './judge.mjs';
import { getConversationRunner } from '../agents/cli.mjs';
import { buildLearningProfile, extractFeedbackTerms } from './learning.mjs';
import {
  getDiscovery,
  getDiscoverySettings,
  listDiscoveries,
  loadAllDiscoveries,
  recordFeedback,
  recordJudgedPair,
  releaseUsageSlot,
  reserveUsageSlot,
  saveDiscovery,
  updateDiscovery,
  updateDiscoverySettings as storeUpdateDiscoverySettings,
  VALID_VERDICTS,
} from './store.mjs';
import { canonicalPairKey } from './text-utils.mjs';
import { resolveArchiveRefText } from './units.mjs';

const VERDICT_SET = new Set(VALID_VERDICTS);
const ERROR_COOLDOWN_MS = 10 * 60 * 1000;
const inFlightPairs = new Set();
const recentPairErrors = new Map();
const activeLookControllers = new Map(); // resolvedArchiveDir -> Set<{ ac, reason }>
const activeContestAnswers = new Set();

export function isContestAnswerInFlight(archiveDir, discoveryId) {
  return activeContestAnswers.has(`${path.resolve(archiveDir)}\0${discoveryId}`);
}

/**
 * Abort any active `lookForDiscovery` runs for an archive (for example when you turn mode Off).
 */
/** Why nothing is sent before you have said yes to this agent, or when it has become more than you said yes to. */
export const NOT_ASKED = 'You have not said yes to this yet.';

export function abortActiveLooks(archiveDir, reason = 'Discoveries were turned off.') {
  const key = path.resolve(archiveDir);
  const set = activeLookControllers.get(key);
  if (!set) return;
  for (const entry of [...set]) {
    entry.reason = reason;
    try { entry.ac.abort(); } catch {}
  }
}

/** Runs `fn({ signal, reason })` as a look that `abortActiveLooks` can stop; `reason()` says why it did. */
export async function withLook(archiveDir, signal, fn) {
  const key = path.resolve(archiveDir);
  const entry = { ac: new AbortController(), reason: null };
  if (!activeLookControllers.has(key)) activeLookControllers.set(key, new Set());
  activeLookControllers.get(key).add(entry);
  const onAbort = () => entry.ac.abort();
  if (signal?.aborted) onAbort();
  else signal?.addEventListener('abort', onAbort, { once: true });
  try {
    return await fn({ signal: entry.ac.signal, reason: () => entry.reason });
  } finally {
    signal?.removeEventListener('abort', onAbort);
    const all = activeLookControllers.get(key);
    all?.delete(entry);
    if (all?.size === 0) activeLookControllers.delete(key);
  }
}

function cooldownKey(archiveDir, pairKey) {
  return `${path.resolve(archiveDir)}::${pairKey}`;
}

function isInErrorCooldown(archiveDir, pairKey) {
  const k = cooldownKey(archiveDir, pairKey);
  const ts = recentPairErrors.get(k);
  if (!ts) return false;
  if (Date.now() - ts > ERROR_COOLDOWN_MS) {
    recentPairErrors.delete(k);
    return false;
  }
  return true;
}

function markPairError(archiveDir, pairKey) {
  if (!pairKey) return;
  recentPairErrors.set(cooldownKey(archiveDir, pairKey), Date.now());
  if (recentPairErrors.size > 500) {
    const oldest = recentPairErrors.keys().next().value;
    if (oldest) recentPairErrors.delete(oldest);
  }
}

export function isBroadContainerRef(ref) {
  if (typeof ref !== 'string') return false;
  const r = ref.trim();
  if (r.startsWith('w-')) return true;
  if (r === DAYS || r.startsWith('note-folder:')) return true;
  if (r.startsWith('ms-') && !r.includes('/')) return true;
  if (r.startsWith('t-') && !r.includes(':') && !r.includes('#')) return true;
  return false;
}

function formatLocalOnlyCandidate(cand, excluded = []) {
  return {
    key: cand.key,
    signal: cand.signal,
    score: cand.score,
    whyLocal: cand.whyLocal,
    unjudged: true,
    localOnly: true,
    privateRefs: excluded.map((e) => e.ref).filter(Boolean),
    left: {
      ref: cand.left.ref,
      workTitle: cand.left.workTitle,
      ...(cand.left.folder !== undefined ? { folder: cand.left.folder } : {}),
      author: cand.left.author,
      quote: cand.left.quote,
      start: cand.left.start,
      end: cand.left.end,
    },
    right: {
      ref: cand.right.ref,
      workTitle: cand.right.workTitle,
      ...(cand.right.folder !== undefined ? { folder: cand.right.folder } : {}),
      author: cand.right.author,
      quote: cand.right.quote,
      start: cand.right.start,
      end: cand.right.end,
    },
  };
}

function httpError(statusCode, message) {
  const err = new Error(message);
  err.statusCode = statusCode;
  return err;
}

/**
 * Look for one real discovery across the archive (or `about` one ref, or `between` two refs).
 * Enforces `settings.mode !== 'off'` (unless `allowWhenOff: true`), privacy exclusions,
 * non-repetition of refused/contested/existing pairs (including concurrent in-flight pairs),
 * and atomic daily agent-call ceiling. Emits `onLooking` as each real candidate is tried.
 * "None" is an ordinary, honest outcome.
 */
export async function lookForDiscovery(
  archiveDir,
  {
    between = null,
    about = null,
    agent = null,
    maxAttempts = 4,
    onLooking = null,
    signal = null,
    runner = null,
    archive = null,
    date = todayIso(),
    allowWhenOff = false,
    shouldContinue = null,
  } = {}
) {
  const settings = await getDiscoverySettings(archiveDir, { date });
  const chosenAgent = normalizeAgentId(agent || settings.agent || 'claude');
  if (!chosenAgent) {
    throw httpError(400, 'Invalid agent. Expected claude, codex, or antigravity.');
  }
  if (typeof runner !== 'function') {
    assertIsolatedJudgeAgent(chosenAgent);
  }

  if (settings.mode === 'off' && !allowWhenOff) {
    return {
      status: 'none',
      modeOff: true,
      reason: 'Discoveries are turned off. Switch mode to "ask" or "daily" in settings first.',
      attempts: 0,
    };
  }

  if (settings.usedToday >= settings.ceiling) {
    return {
      status: 'none',
      reason: `Daily ceiling of ${settings.ceiling} agent calls reached (${settings.usedToday}/${settings.ceiling} used today).`,
      attempts: 0,
      ceilingReached: true,
    };
  }

  const loadedArchive = archive || await loadArchive(archiveDir);
  const profile = await buildLearningProfile(archiveDir, { archive: loadedArchive, includeTasteDigest: true });
  const existingDiscoveries = await loadAllDiscoveries(archiveDir);
  const existingByPairKey = new Map();
  for (const d of existingDiscoveries) {
    if (d?.pairKey) existingByPairKey.set(d.pairKey, d);
  }

  const localModelName = settings.localEmbeddings?.enabled && settings.localEmbeddings?.model
    ? settings.localEmbeddings.model
    : null;

  let candidates = [];
  const localOnly = [];
  const effectiveAbout = (Array.isArray(between) && between.length === 1 && typeof between[0] === 'string' && between[0].trim())
    ? between[0].trim()
    : about;

  if (Array.isArray(between) && between.length === 2) {
    const [refA, refB] = between;
    if (isLinkedNoteRef(refA) && isLinkedNoteRef(refB) && areTwoNotesDirectlyLinkedSync(archiveDir, loadedArchive, refA, refB)) {
      return {
        status: 'none',
        alreadyLinked: true,
        reason: 'These two notes already link to each other.',
        attempts: 0,
      };
    }
    if (isBroadContainerRef(refA) || isBroadContainerRef(refB)) {
      const containerPriv = await checkRefsPrivacy(archiveDir, [{ ref: refA }, { ref: refB }], { archive: loadedArchive });
      if (!containerPriv.allowed) {
        // Finding candidates is local, so strong unjudged pairs may be shown locally; never sent to any agent.
        const pairList = await buildCandidatesBetween(loadedArchive, refA, refB, {
          archiveDir,
          localModelName,
          excludeKeys: profile.excludedKeys,
          limit: Math.max(8, maxAttempts * 2),
          useCache: true,
        });
        for (const c of pairList) {
          if (profile.excludedRefPairs.has(canonicalPairKey(c.left.ref, c.right.ref))) continue;
          if (isStrongLocalCandidate(c) && localOnly.length < 5) {
            localOnly.push(formatLocalOnlyCandidate(c, containerPriv.excluded));
          }
        }
        return {
          status: 'none',
          blocked: true,
          reason: containerPriv.excluded[0]?.reason || 'One of those works is marked never to be sent to agents.',
          attempts: 0,
          ...(localOnly.length > 0 ? { localOnly } : {}),
        };
      }
      const pairList = await buildCandidatesBetween(loadedArchive, refA, refB, {
        archiveDir,
        localModelName,
        excludeKeys: profile.excludedKeys,
        limit: Math.max(12, maxAttempts * 3),
        useCache: true,
      });
      for (const c of pairList) {
        const refPair = canonicalPairKey(c.left.ref, c.right.ref);
        if (profile.excludedRefPairs.has(refPair)) continue;
        if (isInErrorCooldown(archiveDir, c.key)) continue;
        const priv = await checkRefsPrivacy(archiveDir, [c.left, c.right], { archive: loadedArchive });
        if (!priv.allowed) {
          if (isStrongLocalCandidate(c) && localOnly.length < 5) {
            localOnly.push(formatLocalOnlyCandidate(c, priv.excluded));
          }
          continue;
        }
        candidates.push(c);
        if (candidates.length >= Math.max(1, maxAttempts * 2)) break;
      }
    } else {
      const direct = await buildCandidateBetween(loadedArchive, refA, refB, {
        archiveDir,
        localModelName,
        useCache: true,
      });
      if (!direct) {
        return { status: 'none', reason: 'Could not resolve both requested passages in the archive.', attempts: 0 };
      }
      const priv = await checkRefsPrivacy(archiveDir, [direct.left, direct.right], { archive: loadedArchive });
      if (!priv.allowed) {
        return {
          status: 'none',
          blocked: true,
          reason: priv.excluded[0]?.reason || 'One of those passages is marked never to be sent to agents.',
          attempts: 0,
        };
      }
      const existing = existingByPairKey.get(direct.key);
      if (existing) {
        if (existing.status === 'contested') {
          return {
            status: 'none',
            alreadyContested: true,
            existingDiscoveryId: existing.id,
            reason: 'You already contested this connection; contested discoveries are answered rather than repeated.',
            attempts: 0,
          };
        }
        if (existing.status === 'dismissed') {
          return {
            status: 'none',
            alreadyDismissed: true,
            existingDiscoveryId: existing.id,
            reason: 'You already dismissed this connection. Undo the dismissal if you want to revisit it.',
            attempts: 0,
          };
        }
        return {
          status: 'none',
          duplicate: true,
          existingDiscoveryId: existing.id,
          reason: `A discovery for these exact passages already exists (${existing.id}).`,
          attempts: 0,
        };
      }
      if (profile.contestedPairKeys && profile.contestedPairKeys.has(direct.key)) {
        return {
          status: 'none',
          alreadyContested: true,
          reason: 'You already contested this connection; contested discoveries are not repeated.',
          attempts: 0,
        };
      }
      if (profile.dismissedPairKeys && profile.dismissedPairKeys.has(direct.key)) {
        return {
          status: 'none',
          alreadyDismissed: true,
          reason: 'You already dismissed this connection; dismissed discoveries are not repeated.',
          attempts: 0,
        };
      }
      candidates = [direct];
    }
  } else {
    if (effectiveAbout) {
      const aboutPriv = await checkRefsPrivacy(archiveDir, [{ ref: effectiveAbout }], { archive: loadedArchive });
      if (!aboutPriv.allowed) {
        if (isLinkedNoteRef(effectiveAbout) || isLinkedNoteFolderRef(effectiveAbout)) {
          const localRes = await generateCandidates(loadedArchive, {
            archiveDir,
            about: effectiveAbout,
            excludeKeys: profile.excludedKeys,
            preferences: profile.preferences,
            localModelName,
            limit: 12,
            useCache: true,
          });
          for (const c of localRes.candidates) {
            if (profile.excludedRefPairs.has(canonicalPairKey(c.left.ref, c.right.ref))) continue;
            if (isStrongLocalCandidate(c) && localOnly.length < 5) {
              localOnly.push(formatLocalOnlyCandidate(c, aboutPriv.excluded));
            }
          }
        }
        return {
          status: 'none',
          blocked: true,
          reason: aboutPriv.excluded[0]?.reason || 'That passage or book is marked never to be sent to agents.',
          attempts: 0,
          ...(localOnly.length > 0 ? { localOnly } : {}),
        };
      }
    }
    const privacyChecker = await buildPrivacyChecker(archiveDir, loadedArchive);
    const candRes = await generateCandidates(loadedArchive, {
      archiveDir,
      about: effectiveAbout || null,
      excludeKeys: profile.excludedKeys,
      preferences: profile.preferences,
      localModelName,
      limit: Math.max(40, maxAttempts * 8),
      isRefExcluded: privacyChecker.hasExclusions ? privacyChecker.isExcluded : null,
      isCandidateExcluded: privacyChecker.hasExclusions
        ? (c) => privacyChecker.isExcluded(c.left) || privacyChecker.isExcluded(c.right)
        : null,
      localOnlyLimit: 5,
      useCache: true,
    });
    // Defense-in-depth privacy check (freshly loaded once after candidate generation)
    const postPrivacy = await buildPrivacyChecker(archiveDir, loadedArchive);
    for (const c of candRes.candidates) {
      const refPair = canonicalPairKey(c.left.ref, c.right.ref);
      if (profile.excludedRefPairs.has(refPair)) continue;
      if (isInErrorCooldown(archiveDir, c.key)) continue;
      const priv = postPrivacy.checkEntries([c.left, c.right]);
      if (!priv.allowed) {
        if (isStrongLocalCandidate(c) && localOnly.length < 5) {
          localOnly.push(formatLocalOnlyCandidate(c, priv.excluded));
        }
        continue;
      }
      candidates.push(c);
      if (candidates.length >= Math.max(1, maxAttempts * 2)) break;
    }
    for (const c of candRes.localOnlyCandidates || []) {
      if (localOnly.length >= 5) break;
      const refPair = canonicalPairKey(c.left.ref, c.right.ref);
      if (profile.excludedRefPairs.has(refPair)) continue;
      const priv = postPrivacy.checkEntries([c.left, c.right]);
      if (!priv.allowed && isStrongLocalCandidate(c)) {
        localOnly.push(formatLocalOnlyCandidate(c, priv.excluded));
      }
    }
  }

  if (candidates.length === 0) {
    return {
      status: 'none',
      reason: 'There is nothing new to compare here.',
      attempts: 0,
      ...(localOnly.length > 0 ? { localOnly } : {}),
    };
  }

  const maxToTry = Math.max(1, Number(maxAttempts) || 4);
  let attempts = 0;
  let lastReason = 'None of the candidate pairs held up as a genuine connection.';

  const resolvedArchiveKey = path.resolve(archiveDir);
  const lookAc = new AbortController();
  const lookEntry = { ac: lookAc, reason: null };
  let lookSet = activeLookControllers.get(resolvedArchiveKey);
  if (!lookSet) {
    lookSet = new Set();
    activeLookControllers.set(resolvedArchiveKey, lookSet);
  }
  lookSet.add(lookEntry);
  const onParentAbort = () => {
    try { lookAc.abort(); } catch {}
  };
  if (signal) {
    if (signal.aborted) lookAc.abort();
    else signal.addEventListener('abort', onParentAbort, { once: true });
  }

  try {
    for (let i = 0; i < candidates.length && attempts < maxToTry; i++) {
      if (lookAc.signal.aborted) {
        return {
          status: 'none',
          aborted: true,
          ...(lookEntry.reason ? { modeOff: true } : {}),
          reason: lookEntry.reason || 'Search was cancelled.',
          attempts,
        };
      }

      // Re-check live settings (mode and daily ceiling) before EVERY agent call so choosing
      // Off or exhausting the daily limit stops any multi-attempt look immediately.
      const liveSettings = await getDiscoverySettings(archiveDir, { date });
      if (liveSettings.mode === 'off' && !allowWhenOff) {
        return {
          status: 'none',
          modeOff: true,
          reason: 'Discoveries were turned off.',
          attempts,
        };
      }
      if (liveSettings.usedToday >= liveSettings.ceiling) {
        return {
          status: 'none',
          reason: `Daily ceiling of ${liveSettings.ceiling} agent calls reached.`,
          attempts,
          ceilingReached: true,
        };
      }

      // Re-check caller gate (typing activity, battery power, per-day target) before EVERY call.
      if (typeof shouldContinue === 'function') {
        const gate = await shouldContinue();
        if (gate === false || (gate && gate.ok === false)) {
          return {
            status: 'none',
            paused: true,
            reason: (gate && gate.reason) || 'Discovery check paused.',
            attempts,
          };
        }
      }

      const cand = candidates[i];
      const flightKey = cooldownKey(archiveDir, cand.key);
      if (inFlightPairs.has(flightKey)) {
        lastReason = 'That passage pair is already being checked.';
        continue;
      }
      inFlightPairs.add(flightKey);

      let slot = null;
      try {
        slot = await reserveUsageSlot(archiveDir, {
          agent: chosenAgent,
          purpose: 'judge',
          pairKey: cand.key,
          date,
        });
        if (!slot.allowed) {
          return {
            status: 'none',
            reason: `Daily ceiling of ${slot.ceiling} agent calls reached.`,
            attempts,
            ceilingReached: true,
          };
        }

        attempts += 1;
        if (typeof onLooking === 'function') {
          try {
            await onLooking({
              left: {
                ref: cand.left.ref,
                workTitle: cand.left.workTitle,
                ...(cand.left.folder !== undefined ? { folder: cand.left.folder } : {}),
                author: cand.left.author,
                quote: cand.left.quote,
                start: cand.left.start,
                end: cand.left.end,
              },
              right: {
                ref: cand.right.ref,
                workTitle: cand.right.workTitle,
                ...(cand.right.folder !== undefined ? { folder: cand.right.folder } : {}),
                author: cand.right.author,
                quote: cand.right.quote,
                start: cand.right.start,
                end: cand.right.end,
              },
              signal: cand.signal,
              attempt: attempts,
              total: Math.min(maxToTry, candidates.length),
            });
          } catch (err) {
            await releaseUsageSlot(archiveDir, slot.slotId).catch(() => {});
            throw err;
          }
        }

        let res;
        try {
          res = await judgeCandidate(archiveDir, loadedArchive, cand, {
            agent: chosenAgent,
            tasteDigest: '',
            tasteEntries: profile.tasteEntries,
            runner,
            signal: lookAc.signal,
            date,
          });
        } catch (err) {
          // Refund ONLY when the call never dispatched to an agent (pre-aborted / invalid / not installed).
          if (err?.dispatched === false) {
            await releaseUsageSlot(archiveDir, slot.slotId).catch(() => {});
          } else if (!isAgentsTrouble(err)) {
            markPairError(archiveDir, cand.key);
          }
          if (lookEntry.reason && err?.aborted) {
            return { status: 'none', aborted: true, modeOff: true, reason: lookEntry.reason, attempts };
          }
          throw err;
        }

        if (lookAc.signal.aborted) {
          return {
            status: 'none',
            aborted: true,
            ...(lookEntry.reason ? { modeOff: true } : {}),
            reason: lookEntry.reason || 'Search was cancelled.',
            attempts,
          };
        }

        if (res.blocked || (!res.ok && !res.outboundId)) {
          await releaseUsageSlot(archiveDir, slot.slotId).catch(() => {});
          lastReason = res.reason || 'Passage is marked never to be sent to agents.';
          continue;
        }

        if (res.accepted && res.discovery) {
          const saved = await saveDiscovery(archiveDir, res.discovery);
          await recordJudgedPair(archiveDir, {
            pairKey: cand.key,
            refA: cand.left.ref,
            refB: cand.right.ref,
            signal: cand.signal,
            accepted: true,
            discoveryId: saved.id,
            agent: chosenAgent,
            date,
          });
          broadcastArchiveChange(archiveDir, [{ kind: 'discovery', action: 'add', id: saved.id }]);
          return { status: 'found', discovery: saved, attempts };
        }

        lastReason = (res.malformed ? UNREADABLE : res.reason) || lastReason;
        // Record ONLY genuine non-malformed refusals in judged.jsonl so transient garbled replies
        // never permanently ban a pair; put malformed glitches into temporary cooldown instead.
        if (!res.malformed) {
          await recordJudgedPair(archiveDir, {
            pairKey: cand.key,
            refA: cand.left.ref,
            refB: cand.right.ref,
            signal: cand.signal,
            accepted: false,
            agent: chosenAgent,
            reason: res.reason,
            date,
          });
        } else {
          markPairError(archiveDir, cand.key);
        }
      } finally {
        inFlightPairs.delete(flightKey);
      }
    }

    return { status: 'none', reason: lastReason, attempts, ...(localOnly.length > 0 ? { localOnly } : {}) };
  } finally {
    if (signal) signal.removeEventListener('abort', onParentAbort);
    const s = activeLookControllers.get(resolvedArchiveKey);
    if (s) {
      s.delete(lookEntry);
      if (s.size === 0) activeLookControllers.delete(resolvedArchiveKey);
    }
  }
}

/**
 * Record a reader verdict on a discovery ('kept' | 'contested' | 'dismissed' | 'new' undo).
 * Preserves the reader's verbatim reason without altering a single character.
 * When `verdict === 'contested'` and `answer === true`, asks an agent to answer the objection
 * and appends `{ agent, date, stance, text }` to `discovery.answers[]`.
 */
export async function applyDiscoveryVerdict(
  archiveDir,
  discoveryId,
  {
    verdict,
    reason = '',
    answer = false,
    agent = null,
    runner = null,
    signal = null,
    archive = null,
    date = todayIso(),
    allowWhenOff = false,
    shouldContinue = null,
  } = {}
) {
  const cleanVerdict = typeof verdict === 'string' ? verdict.trim().toLowerCase() : '';
  if (!VERDICT_SET.has(cleanVerdict)) {
    throw httpError(400, `Invalid verdict "${verdict}". Expected new, kept, contested, or dismissed.`);
  }
  if (reason !== undefined && reason !== null && typeof reason !== 'string') {
    throw httpError(400, 'reason must be a string.');
  }
  const verbatimReason = typeof reason === 'string' ? reason : '';
  if (cleanVerdict === 'contested' && answer) {
    const pre = await getDiscovery(archiveDir, discoveryId);
    if (!pre) throw httpError(404, `Discovery ${discoveryId} was not found.`);
    const hasReason = Boolean(verbatimReason.trim() || pre.response?.text?.trim() || (typeof pre.response === 'string' && pre.response.trim()));
    if (!hasReason) {
      throw httpError(400, 'A contested discovery needs a reason before an agent can answer it.');
    }
    const ownerAgent = normalizeAgentId(pre.agent);
    const requestedAgent = agent != null && String(agent).trim() ? normalizeAgentId(agent) : null;
    if (agent != null && String(agent).trim() && !requestedAgent) {
      throw httpError(400, 'Invalid agent.');
    }
    if (ownerAgent && requestedAgent && requestedAgent !== ownerAgent) {
      throw httpError(400, `This discovery was made by ${ownerAgent}; only ${ownerAgent} can answer it.`);
    }
    if (typeof runner !== 'function' && !getConversationRunner()) {
      const settings = await getDiscoverySettings(archiveDir, { date });
      const chosen = ownerAgent || requestedAgent || normalizeAgentId(settings.agent) || 'claude';
      assertIsolatedContestAgent(chosen);
    }
  }

  const updated = await updateDiscovery(archiveDir, discoveryId, (d) => {
    d.status = cleanVerdict;
    if ((cleanVerdict === 'contested' || cleanVerdict === 'dismissed') && verbatimReason.trim()) {
      d.response = { date, verdict: cleanVerdict, text: verbatimReason };
    } else if (cleanVerdict === 'new') {
      // Undo restores status to 'new' without deleting any earlier reader response history
    }
    return d;
  });

  // Avoid loading the entire archive on every verdict click when discovery already carries sourceWorks/provenances
  let provenances = Array.isArray(updated.provenances) ? updated.provenances.slice(0, 2) : [];
  let workIds = Array.isArray(updated.sourceWorks) ? updated.sourceWorks.slice() : [];
  let loadedArchive = archive || null;
  if (provenances.length < 2 || workIds.length === 0) {
    loadedArchive = loadedArchive || await loadArchive(archiveDir).catch(() => null);
    if (loadedArchive) {
      const pList = [];
      const wList = [];
      for (const n of (updated.nodes || []).slice(0, 2)) {
        const resolved = n?.ref ? resolveArchiveRefText(loadedArchive, n.ref, archiveDir) : null;
        if (resolved?.provenance) pList.push(resolved.provenance);
        const wid = resolved?.sourceWorkId || resolved?.workId;
        if (wid) wList.push(wid);
      }
      if (pList.length >= 2) provenances = pList;
      if (wList.length > 0) workIds = [...new Set([...workIds, ...wList])];
    }
  }

  await recordFeedback(archiveDir, {
    discoveryId: updated.id,
    pairKey: updated.pairKey || null,
    signal: updated.signal || null,
    kind: updated.kind || null,
    provenances,
    workIds,
    verdict: cleanVerdict,
    reason: verbatimReason,
    terms: extractFeedbackTerms(updated, verbatimReason),
    date,
  });

  let finalDiscovery = updated;
  let answerResult = null;
  if (cleanVerdict === 'contested' && answer) {
    const ansRes = await respondToContestedDiscovery(archiveDir, discoveryId, {
      agent,
      objection: verbatimReason || undefined,
      runner,
      signal,
      archive: loadedArchive,
      date,
      allowWhenOff,
    });
    answerResult = ansRes;
    if (ansRes.discovery) finalDiscovery = ansRes.discovery;
  }

  return { discovery: finalDiscovery, answerResult };
}

/**
 * Ask an agent to answer an already-contested discovery and append the reply to `answers[]`.
 * Enforces `settings.mode !== 'off'` (unless `allowWhenOff: true`), privacy exclusions
 * (including persisted sourceWorks/sourceRefs and quote verification against reused note IDs),
 * and the daily usage ceiling.
 */
export async function respondToContestedDiscovery(
  archiveDir,
  discoveryId,
  {
    agent = null,
    objection = null,
    runner = null,
    signal = null,
    onDelta = null,
    archive = null,
    date = todayIso(),
    allowWhenOff = false,
    shouldContinue = null,
  } = {}
) {
  const existing = await getDiscovery(archiveDir, discoveryId);
  if (!existing) throw httpError(404, `Discovery ${discoveryId} was not found.`);
  if (existing.status !== 'contested') {
    throw httpError(400, 'Only a contested discovery can be answered.');
  }

  const settings = await getDiscoverySettings(archiveDir, { date });
  const ownerAgent = normalizeAgentId(existing.agent);
  const requestedAgent = agent != null && String(agent).trim() ? normalizeAgentId(agent) : null;
  if (agent != null && String(agent).trim() && !requestedAgent) {
    throw httpError(400, 'Invalid agent.');
  }
  if (ownerAgent && requestedAgent && requestedAgent !== ownerAgent) {
    throw httpError(400, `This discovery was made by ${ownerAgent}; only ${ownerAgent} can answer it.`);
  }
  const chosenAgent = ownerAgent || requestedAgent || normalizeAgentId(settings.agent) || 'claude';
  if (typeof runner !== 'function' && !getConversationRunner()) {
    assertIsolatedContestAgent(chosenAgent);
  }

  if (settings.mode === 'off' && !allowWhenOff) {
    return {
      ok: true,
      blocked: false,
      modeOff: true,
      discovery: existing,
      answer: null,
      reason: 'Discoveries are turned off. Switch mode to "ask" or "daily" in settings before asking an agent to answer.',
    };
  }

  const resolvedArchiveKey = path.resolve(archiveDir);
  const answerLockKey = `${resolvedArchiveKey}\0${discoveryId}`;
  if (activeContestAnswers.has(answerLockKey)) {
    throw httpError(409, 'This discovery is already being answered.');
  }
  activeContestAnswers.add(answerLockKey);

  const contestAc = new AbortController();
  const contestEntry = { ac: contestAc, reason: null };
  let activeSet = activeLookControllers.get(resolvedArchiveKey);
  if (!activeSet) {
    activeSet = new Set();
    activeLookControllers.set(resolvedArchiveKey, activeSet);
  }
  activeSet.add(contestEntry);
  const onParentAbort = () => {
    try { contestAc.abort(); } catch {}
  };
  if (signal) {
    if (signal.aborted) contestAc.abort();
    else signal.addEventListener('abort', onParentAbort, { once: true });
  }

  let slot = null;
  let ansRes;
  try {
    const loadedArchive = archive || await loadArchive(archiveDir);
    if (contestAc.signal.aborted) {
      return {
        ok: true,
        blocked: false,
        aborted: true,
        ...(contestEntry.reason ? { modeOff: true } : {}),
        discovery: existing,
        answer: null,
        reason: contestEntry.reason || 'Answer request was cancelled.',
      };
    }

    const priv = await checkRefsPrivacy(archiveDir, discoveryPrivacyCheckItems(existing, { archive: loadedArchive }), { archive: loadedArchive });
    if (!priv.allowed) {
      return {
        ok: true,
        blocked: true,
        discovery: existing,
        answer: null,
        reason: priv.excluded[0]?.reason || 'Passage is marked never to be sent to agents.',
      };
    }

    const verified = verifyDiscoveryNodesInArchive(loadedArchive, existing, archiveDir);
    if (!verified.valid) {
      return {
        ok: false,
        blocked: false,
        discovery: existing,
        answer: null,
        reason: verified.reason,
      };
    }

    // Re-check live settings and abort state immediately before reserving a slot or invoking the agent
    const preCallSettings = await getDiscoverySettings(archiveDir, { date });
    if (contestAc.signal.aborted || (preCallSettings.mode === 'off' && !allowWhenOff)) {
      return {
        ok: true,
        blocked: false,
        aborted: true,
        modeOff: true,
        discovery: existing,
        answer: null,
        reason: contestEntry.reason || 'Discoveries were turned off.',
      };
    }

    slot = await reserveUsageSlot(archiveDir, {
      agent: chosenAgent,
      purpose: 'contest-answer',
      discoveryId: existing.id,
      date,
    });
    if (!slot.allowed) {
      return {
        ok: false,
        blocked: false,
        ceilingReached: true,
        discovery: existing,
        answer: null,
        reason: `Daily ceiling of ${slot.ceiling} agent calls reached.`,
      };
    }

    const postSlotSettings = await getDiscoverySettings(archiveDir, { date });
    if (contestAc.signal.aborted || (postSlotSettings.mode === 'off' && !allowWhenOff)) {
      await releaseUsageSlot(archiveDir, slot.slotId).catch(() => {});
      return {
        ok: true,
        blocked: false,
        aborted: true,
        modeOff: true,
        discovery: existing,
        answer: null,
        reason: contestEntry.reason || 'Discoveries were turned off.',
      };
    }

    try {
      ansRes = await answerContestedDiscovery(archiveDir, loadedArchive, existing, {
        agent: chosenAgent,
        objection,
        runner,
        signal: contestAc.signal,
        onDelta,
        date,
      });
    } catch (err) {
      if (err?.dispatched === false) {
        await releaseUsageSlot(archiveDir, slot.slotId).catch(() => {});
      }
      if (contestEntry.reason && err?.aborted) {
        return {
          ok: true,
          blocked: false,
          aborted: true,
          modeOff: true,
          discovery: existing,
          answer: null,
          reason: contestEntry.reason,
        };
      }
      throw err;
    }

    if (contestAc.signal.aborted) {
      return {
        ok: true,
        blocked: false,
        aborted: true,
        ...(contestEntry.reason ? { modeOff: true } : {}),
        discovery: existing,
        answer: null,
        reason: contestEntry.reason || 'Answer request was cancelled.',
      };
    }

    const postSettings = await getDiscoverySettings(archiveDir, { date });
    if (postSettings.mode === 'off' && !allowWhenOff) {
      return {
        ok: true,
        blocked: false,
        aborted: true,
        modeOff: true,
        discovery: existing,
        answer: null,
        reason: 'Discoveries were turned off.',
      };
    }

    if (ansRes.blocked || (!ansRes.ok && !ansRes.outboundId)) {
      await releaseUsageSlot(archiveDir, slot.slotId).catch(() => {});
    }
    if (!ansRes.ok || ansRes.blocked || !ansRes.answer) {
      return { ...ansRes, discovery: existing };
    }

    let savedAnswer = false;
    const saved = await updateDiscovery(archiveDir, discoveryId, (d) => {
      if (d.status !== 'contested') return d;
      d.answers = Array.isArray(d.answers) ? [...d.answers, ansRes.answer] : [ansRes.answer];
      savedAnswer = true;
      return d;
    });
    if (!savedAnswer) {
      return {
        ok: true,
        blocked: false,
        aborted: true,
        discovery: saved,
        answer: null,
        reason: 'This discovery is no longer contested.',
      };
    }

    return { ok: true, blocked: false, discovery: saved, answer: ansRes.answer, outboundId: ansRes.outboundId };
  } finally {
    activeContestAnswers.delete(answerLockKey);
    if (signal) signal.removeEventListener('abort', onParentAbort);
    const s = activeLookControllers.get(resolvedArchiveKey);
    if (s) {
      s.delete(contestEntry);
      if (s.size === 0) activeLookControllers.delete(resolvedArchiveKey);
    }
  }
}

/**
 * Return graph links for all non-dismissed discoveries with discovery id and reason (`why`).
 */
export async function getDiscoveryGraphLinks(archiveDir) {
  const discoveries = await loadAllDiscoveries(archiveDir);
  const links = [];
  for (const d of discoveries) {
    if (!d || d.status === 'dismissed') continue;
    const nodes = Array.isArray(d.nodes) ? d.nodes : [];
    if (nodes.length < 2 || !nodes[0]?.ref || !nodes[1]?.ref) continue;
    links.push({
      discovery: d.id,
      from: nodes[0].ref,
      to: nodes[1].ref,
      why: d.thesis || d.title || 'Discovery link',
      agent: d.agent,
      strength: d.strength,
      status: d.status,
      kind: d.kind,
    });
  }
  return links;
}

export async function updateDiscoverySettings(archiveDir, patch = {}, opts = {}) {
  const updated = await storeUpdateDiscoverySettings(archiveDir, patch, opts);
  if (updated.mode === 'off') {
    abortActiveLooks(archiveDir, 'Discoveries were turned off.');
  } else if ('agent' in patch && updated.asks) {
    abortActiveLooks(archiveDir, NOT_ASKED);
  }
  return updated;
}

export {
  getDiscovery,
  getDiscoverySettings,
  listDiscoveries,
  loadAllDiscoveries,
};
