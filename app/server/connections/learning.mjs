// Preference learning from reader verdicts (kept, contested with reason, dismissed, and 'new' undo).
// Collapses feedback per discovery to its CURRENT effective verdict so undoing with 'new'
// cleanly reverses any prior weight shift. Builds:
//   - excludedKeys & excludedRefPairs (dismissed, contested, existing, and previously refused pairs)
//   - local candidate re-ranking preferences (signalWeights, provenanceWeights, workPairWeights,
//     penalizedTerms) compatible with candidates.mjs
//   - a privacy-filtered plain-English tasteDigest for judge.mjs (never mentioning excluded refs)

import { canonicalPairKey, extractContentTokens } from './text-utils.mjs';
import { resolveArchiveRefText } from './units.mjs';
import { checkRefsPrivacy, discoveryPrivacyCheckItems, verifyDiscoveryNodesInArchive } from './judge.mjs';
import { loadAllDiscoveries, readFeedbackLog, readJudgedLog } from './store.mjs';

function clamp(v, lo, hi) {
  return v < lo ? lo : v > hi ? hi : v;
}

function ratioWeight(pos, neg, { min = 0.4, max = 1.8, prior = 2 } = {}) {
  const total = pos + neg;
  if (total === 0) return 1;
  const rate = (pos + prior * 0.5) / (total + prior);
  return Math.round(clamp(min + (max - min) * rate, min, max) * 1000) / 1000;
}

function metadataFromDiscovery(d, archive, archiveDir = null) {
  const nodes = Array.isArray(d?.nodes) ? d.nodes : [];
  const provenances = [];
  const workIds = [];
  const sourceRefs = [];
  const refs = [];
  const verified = (archive || archiveDir) ? verifyDiscoveryNodesInArchive(archive, d, archiveDir) : { valid: false, resolved: [] };
  const allResolved = verified.valid;
  for (let i = 0; i < Math.min(2, nodes.length); i++) {
    const n = nodes[i];
    if (!n?.ref) continue;
    refs.push(n.ref);
    const resolved = verified.resolved[i] || ((archive || archiveDir) ? resolveArchiveRefText(archive, n.ref, archiveDir) : null);
    if (resolved?.provenance) provenances.push(resolved.provenance);
    const wid = resolved?.sourceWorkId || resolved?.workId;
    if (wid) workIds.push(wid);
    for (const ref of resolved?.targetRefs || [resolved?.targetRef]) if (ref && !sourceRefs.includes(ref)) sourceRefs.push(ref);
    if (resolved?.textId && !sourceRefs.includes(resolved.textId)) sourceRefs.push(resolved.textId);
  }
  if (Array.isArray(d?.sourceWorks)) {
    for (const sw of d.sourceWorks) {
      if (sw && !workIds.includes(sw)) workIds.push(sw);
    }
  }
  if (Array.isArray(d?.sourceRefs)) {
    for (const sr of d.sourceRefs) {
      if (sr && !sourceRefs.includes(sr)) sourceRefs.push(sr);
    }
  }
  if (provenances.length < 2 && Array.isArray(d?.provenances)) {
    for (const p of d.provenances) provenances.push(p);
  }
  return { refs, provenances, workIds, sourceRefs, allResolved };
}

/**
 * Extract distinctive stems from a verdict reason and discovery title/thesis for feedback logging.
 */
export function extractFeedbackTerms(discovery, reason = '') {
  const src = [
    reason,
    discovery?.title || '',
    discovery?.thesis || '',
  ].filter(Boolean).join(' ');
  const { stems } = extractContentTokens(src);
  const seen = new Set();
  const out = [];
  for (const s of stems) {
    if (s.length < 4 || seen.has(s)) continue;
    seen.add(s);
    out.push(s);
    if (out.length >= 12) break;
  }
  return out;
}

/**
 * Build the active preference profile, exclusion sets, and privacy-filtered taste digest
 * from the archive's stored discoveries, feedback history, and judged pair history.
 */
export async function buildLearningProfile(archiveDir, { archive = null, includeTasteDigest = true } = {}) {
  const [discoveries, feedbackRows, judgedRows] = await Promise.all([
    loadAllDiscoveries(archiveDir),
    readFeedbackLog(archiveDir),
    readJudgedLog(archiveDir),
  ]);

  const excludedKeys = new Set();
  const excludedRefPairs = new Set();

  // Never repeat any candidate pair that an agent already refused or accepted
  for (const row of judgedRows) {
    if (row.pairKey) excludedKeys.add(row.pairKey);
    if (row.refA && row.refB && row.accepted === false) {
      // Only key by content-hashed pairKey when present; ref-pair fallback when pairKey absent
      if (!row.pairKey) excludedRefPairs.add(canonicalPairKey(row.refA, row.refB));
    }
  }

  // Collapse feedback chronologically by discoveryId so latest verdict (including 'new' undo!) wins
  const latestFeedback = new Map();
  for (const row of feedbackRows) {
    if (!row?.discoveryId) continue;
    latestFeedback.set(row.discoveryId, row);
  }
  // Track pairKeys whose latest verdict is 'contested' or 'dismissed' even if the discovery file was moved to trash
  const contestedPairKeys = new Set();
  const dismissedPairKeys = new Set();
  for (const row of latestFeedback.values()) {
    if (row.verdict === 'contested' && row.pairKey) {
      contestedPairKeys.add(row.pairKey);
      excludedKeys.add(row.pairKey);
    } else if (row.verdict === 'dismissed' && row.pairKey) {
      dismissedPairKeys.add(row.pairKey);
      excludedKeys.add(row.pairKey);
    }
  }

  const discoveryById = new Map();
  for (const d of discoveries) {
    discoveryById.set(d.id, d);
    if (d.pairKey) {
      excludedKeys.add(d.pairKey);
    } else if (Array.isArray(d.nodes) && d.nodes.length >= 2 && d.nodes[0]?.ref && d.nodes[1]?.ref) {
      // Coarse ref-pair fallback ONLY when a hand-edited discovery lacks a content-hashed pairKey
      excludedRefPairs.add(canonicalPairKey(d.nodes[0].ref, d.nodes[1].ref));
    }
  }

  // Accumulate counts per signal, provenance pair, work pair, and penalized terms
  const signalStats = new Map();
  const provStats = new Map();
  const workPairStats = new Map();
  const negTermCounts = new Map();
  const posTermCounts = new Map();

  const bump = (map, key, isPos, weight = 1) => {
    if (!key) return;
    let st = map.get(key);
    if (!st) { st = { pos: 0, neg: 0 }; map.set(key, st); }
    if (isPos) st.pos += weight;
    else st.neg += weight;
  };

  const keptExamples = [];
  const rejectedExamples = [];

  // Combine current on-disk discoveries with any historical feedback for trashed discoveries
  const allIds = new Set([...discoveryById.keys(), ...latestFeedback.keys()]);
  for (const id of allIds) {
    const d = discoveryById.get(id) || null;
    const fb = latestFeedback.get(id) || null;
    const verdict = d ? d.status : fb?.verdict;
    if (!verdict || verdict === 'new') continue; // 'new' (including undo!) contributes zero bias

    const isKept = verdict === 'kept';
    const isNeg = verdict === 'dismissed' || verdict === 'contested';
    if (!isKept && !isNeg) continue;

    // Never repeat contested or dismissed pairs even if the discovery file was later trashed
    if (isNeg && fb?.pairKey) excludedKeys.add(fb.pairKey);

    // Contested carries slightly stronger negative weight (1.35) than silent dismissal (1.0)
    const w = verdict === 'contested' ? 1.35 : 1.0;

    const signal = d?.signal || fb?.signal || null;
    const meta = d
      ? metadataFromDiscovery(d, archive, archiveDir)
      : { refs: [], provenances: fb?.provenances || [], workIds: fb?.workIds || [], sourceRefs: [], allResolved: false };
    const provenances = meta.provenances.length >= 2 ? meta.provenances : (fb?.provenances || []);
    const workIds = [...new Set([...(meta.workIds || []), ...(fb?.workIds || [])].filter(Boolean))];

    bump(signalStats, signal, isKept, w);
    if (provenances.length >= 2) {
      const provKey = [provenances[0], provenances[1]].sort().join(':');
      bump(provStats, provKey, isKept, w);
    }
    if (workIds.length >= 2) {
      bump(workPairStats, canonicalPairKey(workIds[0], workIds[1]), isKept, w);
    }

    // Use the reason that belongs to the CURRENT verdict (never re-attribute a withdrawn
    // contest reason to a later silent dismissal!).
    let reasonText = '';
    if (fb && fb.verdict === verdict) {
      reasonText = typeof fb.reason === 'string' ? fb.reason : '';
    } else if (d && typeof d.response?.text === 'string' && (!d.response.verdict || d.response.verdict === verdict)) {
      reasonText = d.response.text;
    }

    const terms = (fb && fb.verdict === verdict && fb.terms && fb.terms.length > 0)
      ? fb.terms
      : extractFeedbackTerms(d, reasonText);
    for (const t of terms) {
      if (isKept) posTermCounts.set(t, (posTermCounts.get(t) || 0) + 1);
      else negTermCounts.set(t, (negTermCounts.get(t) || 0) + w);
    }

    if (d) {
      if (isKept) {
        keptExamples.push({ d, refs: meta.refs, workIds, sourceRefs: meta.sourceRefs, allResolved: meta.allResolved });
      } else {
        rejectedExamples.push({ d, verdict, reason: reasonText, refs: meta.refs, workIds, sourceRefs: meta.sourceRefs, allResolved: meta.allResolved });
      }
    }
  }

  const signalWeights = {};
  for (const [sig, st] of signalStats) {
    signalWeights[sig] = ratioWeight(st.pos, st.neg, { min: 0.35, max: 1.85, prior: 2 });
  }

  const provenanceWeights = {};
  for (const [pk, st] of provStats) {
    provenanceWeights[pk] = ratioWeight(st.pos, st.neg, { min: 0.5, max: 1.6, prior: 2 });
  }

  const workPairWeights = {};
  for (const [wk, st] of workPairStats) {
    workPairWeights[wk] = ratioWeight(st.pos, st.neg, { min: 0.45, max: 1.55, prior: 2 });
  }

  // Penalize terms that repeatedly appear in dismissed/contested items and not kept items
  const penalizedTerms = {};
  for (const [term, negScore] of negTermCounts) {
    const posScore = posTermCounts.get(term) || 0;
    const net = negScore - posScore * 1.2;
    if (net >= 1) {
      penalizedTerms[term] = Math.round(clamp(0.06 + net * 0.04, 0.06, 0.24) * 1000) / 1000;
    }
  }

  // Build privacy-filtered plain-English taste digest & structured tasteEntries.
  // Fail closed: omit any entry whose referenced passages no longer exist with their original
  // verbatim quote in the current archive (e.g. deleted or reused note ID on a private book/chapter)
  // OR whose refs/sourceWorks/sourceRefs match privacy/exclusions.json!
  let tasteDigest = '';
  const tasteEntries = [];
  if (includeTasteDigest && archive && (keptExamples.length > 0 || rejectedExamples.length > 0)) {
    const isItemPrivacySafe = async (item) => {
      if (!item.allResolved || !item.refs || item.refs.length < 2) return false;
      const checkItems = discoveryPrivacyCheckItems(
        {
          nodes: item.d?.nodes || item.refs.map((ref) => ({ ref })),
          sourceWorks: [...new Set([...(item.d?.sourceWorks || []), ...(item.workIds || [])])],
          sourceRefs: [...new Set([...(item.d?.sourceRefs || []), ...(item.sourceRefs || [])])],
        },
        { archive }
      );
      const priv = await checkRefsPrivacy(archiveDir, checkItems, { archive });
      return priv.allowed;
    };

    const lines = [];
    const safeKept = [];
    for (const item of keptExamples.slice(0, 12)) {
      if (await isItemPrivacySafe(item)) safeKept.push(item);
      if (safeKept.length >= 3) break;
    }
    const safeRej = [];
    for (const item of rejectedExamples.slice(0, 12)) {
      if (await isItemPrivacySafe(item)) safeRej.push(item);
      if (safeRej.length >= 3) break;
    }

    if (safeKept.length > 0) {
      lines.push('Connections the reader kept:');
      for (const item of safeKept) {
        const line = `- Kept: ${item.d.title} (${item.d.kind}): ${item.d.thesis}`;
        lines.push(line);
        const entryNodes = Array.isArray(item.d.nodes)
          ? item.d.nodes.slice(0, 2).map((n) => ({ ref: n.ref, quote: n.quote }))
          : [];
        tasteEntries.push({ refs: item.refs, nodes: entryNodes, workIds: item.workIds, sourceRefs: item.sourceRefs, line });
      }
    }
    if (safeRej.length > 0) {
      lines.push('Connections the reader dismissed or contested:');
      for (const item of safeRej) {
        const why = item.reason ? ` — reader said: "${item.reason.slice(0, 110)}"` : '';
        const line = `- ${item.verdict}: ${item.d.title}${why}`;
        lines.push(line);
        const entryNodes = Array.isArray(item.d.nodes)
          ? item.d.nodes.slice(0, 2).map((n) => ({ ref: n.ref, quote: n.quote }))
          : [];
        tasteEntries.push({ refs: item.refs, nodes: entryNodes, workIds: item.workIds, sourceRefs: item.sourceRefs, line });
      }
    }
    tasteDigest = lines.join('\n').slice(0, 620);
  }

  return {
    excludedKeys,
    excludedRefPairs,
    contestedPairKeys,
    dismissedPairKeys,
    preferences: {
      signalWeights,
      provenanceWeights,
      workPairWeights,
      penalizedTerms,
    },
    tasteDigest,
    tasteEntries,
    stats: {
      kept: keptExamples.length,
      rejected: rejectedExamples.length,
      excludedPairs: excludedKeys.size,
    },
  };
}
