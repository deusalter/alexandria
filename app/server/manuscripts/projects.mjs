// Studio Projects: groups works and shared note folders via belongs.json (single binding) for #studio/projects.
import fs from 'node:fs/promises';
import { readJsonIfExists, safeResolve, todayIso } from '../fs-atomic.mjs';
import { sentences } from '../../ui/desk/sentences.js';
import { buildSourceIndex, replaceCitationsInText } from '../../ui/js/cite-plain.js';
import { wordsIn } from '../../ui/studio/count.js';
import { castFor } from '../people/index.mjs';
import { projectNotes } from '../notes/store.mjs';
import { getCachedSourcesMap } from '../scholar/sources.mjs';
import { inFolders, isLivingCore, isOldPaper, novelOf } from '../team/novel.mjs';
import { formatChapterKey, isManuscriptId, listDirSafe, manuscriptDir, manuscriptMetaPath } from './paths.mjs';
import { listPlans } from './plans.mjs';
import { listSuggestions } from './suggestions.mjs';
import { listAsked } from '../team/asked.mjs';

const AGENT_LABEL = { claude: 'Claude', codex: 'Codex', antigravity: 'Antigravity' };

const RESTING_DAYS = 45;
const SAME_DAY_WINDOW_MS = 30 * 3_600_000;
const DAY_RE = /^(\d{4})-(\d{2})-(\d{2})$/;

/**
 * Resolve a stored date or timestamp to an epoch millisecond moment.
 * Full ISO timestamps parse directly; local YYYY-MM-DD dates use the real file mtime
 * whenever it lies within the same calendar window (covering every timezone offset) and
 * otherwise fall back to local noon on that date so backdated metadata stays honored.
 */
export function momentOf(raw, fileMtimeMs = 0) {
  const s = String(raw || '').trim();
  const mtime = Number.isFinite(fileMtimeMs) && fileMtimeMs > 0 ? fileMtimeMs : 0;
  if (s) {
    const dayMatch = DAY_RE.exec(s);
    if (dayMatch) {
      const localNoon = new Date(Number(dayMatch[1]), Number(dayMatch[2]) - 1, Number(dayMatch[3]), 12, 0, 0, 0).getTime();
      if (mtime > 0 && Math.abs(mtime - localNoon) <= SAME_DAY_WINDOW_MS) return mtime;
      return Number.isFinite(localNoon) ? localNoon : mtime;
    }
    const parsed = Date.parse(s);
    if (Number.isFinite(parsed)) return parsed;
  }
  return mtime;
}
const STOP_WORDS = new Set([
  'The', 'And', 'But', 'Who', 'What', 'When', 'Where', 'Does', 'Chapter', 'Act', 'Part', 'Low', 'Water', 'Winter',
  'Spring', 'White', 'Ground', 'Rain', 'Salt', 'Third', 'North', 'October', 'Monday', 'Every', 'Memory', 'Compare',
  'Commissioners', 'Michaelmas', 'Easter',
  'Add', 'Ask', 'Begin', 'Bring', 'Build', 'Call', 'Change', 'Check', 'Close', 'Come', 'Continue', 'Cut',
  'Decide', 'Describe', 'Draft', 'Edit', 'End', 'Establish', 'Explain', 'Find', 'Finish', 'Fix', 'Follow',
  'Give', 'Have', 'Hold', 'Introduce', 'Keep', 'Leave', 'Let', 'Link', 'List', 'Look', 'Make', 'Mention',
  'Move', 'Need', 'Note', 'Open', 'Outline', 'Place', 'Plan', 'Prepare', 'Pull', 'Put', 'Read', 'Recall',
  'Remember', 'Remove', 'Resolve', 'Return', 'Reveal', 'Review', 'Revise', 'Rewrite', 'See', 'Send', 'Set',
  'Show', 'Split', 'Start', 'Stay', 'Stop', 'Take', 'Tell', 'Test', 'Think', 'Tighten', 'Trim', 'Try',
  'Turn', 'Update', 'Use', 'Verify', 'Visit', 'Wait', 'Watch', 'Work', 'Write',
]);

function cleanFormatted(raw, maxLen = 280, sources = null) {
  const s = replaceCitationsInText(
    String(raw || '').replace(/<!--[\s\S]*?(?:-->|$)/g, '').replace(/\[\^[^\]]*\]/g, '').replace(/!\[[^\]]*\]\([^)]*\)/g, '')
      .replace(/\[\[([^\]|]+)\|([^\]]+)\]\]/g, '$2').replace(/\[\[([^\]]+)\]\]/g, '$1').replace(/^#{1,6}[ \t]+/gm, '')
      .replace(/^>[ \t]?/gm, ''),
    sources
  ).replace(/\s+/g, ' ').trim();
  if (!s || s.length <= maxLen) return s;
  return s.slice(0, maxLen).replace(/\s+\S*$/, '').trim() || s.slice(0, maxLen).trim();
}

function cleanText(raw, maxLen = 280, sources = null) {
  const s = cleanFormatted(raw, Infinity, sources).replace(/[*_`~]/g, '').replace(/\s+/g, ' ').trim();
  if (!s || s.length <= maxLen) return s;
  return s.slice(0, maxLen).replace(/\s+\S*$/, '').trim() || s.slice(0, maxLen).trim();
}

function lastPageExcerpt(prose, maxChars = 420, cleanFn = cleanText) {
  const paras = String(prose || '').replace(/\r\n?/g, '\n').split(/\n{2,}/).map((p) => cleanFn(p, Infinity)).filter(Boolean);
  if (!paras.length) return [];
  const chosen = [];
  for (let i = paras.length - 1, total = 0; i >= 0; i--) {
    if (chosen.length && total + paras[i].length + 2 > maxChars) break;
    chosen.unshift(paras[i]);
    total += paras[i].length + 2;
    if (chosen.length >= 3 || total >= maxChars) break;
  }
  if (chosen.length === 1 && chosen[0].length > maxChars) {
    const tail = chosen[0];
    const parts = sentences(tail).map(([from, to]) => tail.slice(from, to).trim()).filter(Boolean);
    const kept = [];
    for (let i = parts.length - 1, len = 0; i >= 0; i--) {
      if (kept.length && len + parts[i].length + 1 > maxChars) break;
      kept.unshift(parts[i]);
      len += parts[i].length + 1;
      if (len >= maxChars) break;
    }
    const joined = kept.join(' ') || tail;
    if (joined.length <= maxChars) return [joined];
    const slice = joined.slice(joined.length - maxChars).replace(/^\S+\s+/, '').trim();
    return [slice ? `… ${slice}` : joined.slice(joined.length - maxChars).trim()];
  }
  return chosen;
}

const draftThickness = (w) => (w < 250 ? 2 : w < 700 ? 3 : w < 1600 ? 4 : w < 3200 ? 5 : 6);

function formOf(ch, plan) {
  if (Number(ch.words || 0) > 0) return 'draft';
  const hasPlan = Boolean(plan?.plan?.trim() || plan?.scenes?.length || plan?.lines?.length || ch?.summary?.trim());
  const hasQ = Boolean(plan?.questions?.length);
  if (!hasPlan && !hasQ) return 'empty';
  if (!hasPlan && hasQ) return 'thought';
  return plan?.status === 'thought' && !plan?.plan?.trim() && !plan?.scenes?.length && !plan?.lines?.length ? 'thought' : 'plan';
}

function previewOf(prose, plan, summary, sources = null) {
  const p = cleanText(prose, 280, sources);
  if (p) return { preview: p, previewKind: 'prose' };
  const pl = cleanText(plan?.plan, 260, sources);
  if (pl) return { preview: pl, previewKind: 'plan' };
  if (plan?.scenes?.length) return { preview: cleanText(plan.scenes.slice(0, 4).join(' · '), 240, sources), previewKind: 'plan' };
  if (plan?.questions?.length) return { preview: cleanText(plan.questions[0], 240, sources), previewKind: 'thought' };
  if (plan?.lines?.length) return { preview: cleanText(plan.lines[0], 240, sources), previewKind: 'plan' };
  if (summary?.trim()) return { preview: cleanText(summary, 240, sources), previewKind: 'plan' };
  return { preview: '', previewKind: 'empty' };
}

function stageOfWork(meta, lastEditedMs, nowMs) {
  const explicit = String(meta.stage || meta.state || meta.status || '').toLowerCase();
  if (explicit === 'active') return 'active';
  if (explicit === 'finished' || explicit === 'complete' || explicit === 'done' || meta.finished === true) return 'finished';
  if (explicit === 'resting' || explicit === 'paused' || explicit === 'archived' || meta.resting === true) return 'resting';
  const t = Number.isFinite(lastEditedMs) && lastEditedMs > 0
    ? lastEditedMs
    : momentOf(meta.lastEdited || meta.updated || meta.started || '');
  return t > 0 && (nowMs - t) / 86_400_000 > RESTING_DAYS ? 'resting' : 'active';
}

const workOrderKey = (w) => {
  const rank = w.kind === 'novel' || w.kind === 'book' ? 0 : w.kind === 'stories' || w.kind === 'essay' || w.kind === 'essays' ? 1 : w.kind === 'film' || w.kind === 'screenplay' ? 2 : 3;
  return `${rank}:${String(w.title || '').toLowerCase()}`;
};

function collectStrands(gatherings, plans, cast, proseByN = null) {
  const rawLines = Array.isArray(cast?.lines) ? cast.lines : [];
  if (rawLines.length && gatherings.length) {
    const idxByN = new Map(gatherings.map((g, i) => [g.n, i]));
    return rawLines.map((line) => {
      const stops = [];
      for (const [k, hits] of Object.entries(line.at || {})) {
        const idx = idxByN.get(Number(k));
        if (idx !== undefined && Array.isArray(hits) && hits.length) stops.push(idx);
      }
      const names = [line.name, ...(Array.isArray(line.also) ? line.also : [])].filter((x) => x && x.length >= 2);
      for (let i = 0; i < gatherings.length; i++) {
        if (stops.includes(i)) continue;
        const p = plans[formatChapterKey(gatherings[i].n)];
        const txt = [p?.plan || '', ...(p?.scenes || []), ...(p?.questions || [])].join(' ');
        if (txt && names.some((nm) => txt.includes(nm))) stops.push(i);
      }
      stops.sort((a, b) => a - b);
      return { name: line.name, stops, hits: Number(line.count) || stops.length };
    }).filter((s) => s.stops.length > 0).sort((a, b) => b.stops.length - a.stops.length || b.hits - a.hits).slice(0, 4).map(({ name, stops }) => ({ name, stops }));
  }
  if (gatherings.length <= 1) return [];
  const byName = new Map(), midSentence = new Set();
  for (let i = 0; i < gatherings.length; i++) {
    const p = plans[formatChapterKey(gatherings[i].n)];
    const prose = proseByN?.get(gatherings[i].n) || '';
    const segments = [p?.plan || '', ...(p?.scenes || []), ...(p?.questions || []), ...(prose ? [prose.slice(0, 16000)] : [])].filter(Boolean);
    for (const seg of segments) {
      for (const m of seg.matchAll(/\b([A-Z][a-z]{2,16})\b/g)) {
        const w = m[1];
        if (STOP_WORDS.has(w)) continue;
        const before = seg.slice(0, m.index).trimEnd();
        if (before && !/[.!?:;\n—–-]$/.test(before)) midSentence.add(w);
        if (!byName.has(w)) byName.set(w, new Set());
        byName.get(w).add(i);
      }
    }
  }
  return [...byName.entries()]
    .filter(([name, set]) => midSentence.has(name) || set.size >= 2)
    .map(([name, set]) => ({ name, stops: [...set].sort((a, b) => a - b) }))
    .sort((a, b) => b.stops.length - a.stops.length)
    .slice(0, 3);
}

function findNextOpen(chapters, proseByN, plans, stoppedN, sources = null) {
  if (!chapters.length) return null;
  const chOrder = [...chapters].sort((a, b) => Number(Number(b.n) === Number(stoppedN)) - Number(Number(a.n) === Number(stoppedN)) || Number(b.n) - Number(a.n));
  const askRe = /<!--\s*ask\b([\s\S]*?)-->/gi;
  for (const ch of chOrder) {
    const n = Number(ch.n) || 1, raw = proseByN.get(n) || '';
    const chTitle = ch.title?.trim() || `Chapter ${n}`;
    askRe.lastIndex = 0;
    let m, lastBody = null;
    while ((m = askRe.exec(raw))) {
      const body = m[1].replace(/\s+/g, ' ').trim();
      if (body) lastBody = body;
    }
    if (lastBody) return { kind: 'mark', n, chapterTitle: chTitle, text: cleanText(lastBody, 110, sources) };
    const plan = plans[formatChapterKey(n)];
    const qs = (plan?.questions || []).map((q) => String(q || '').trim()).filter(Boolean);
    if (qs.length) return { kind: 'question', n, chapterTitle: chTitle, text: cleanText(qs.at(-1), 110, sources) };
  }
  const stoppedIdx = chapters.findIndex((c) => Number(c.n) === Number(stoppedN));
  const forward = stoppedIdx >= 0 ? [...chapters.slice(stoppedIdx + 1), ...chapters.slice(0, stoppedIdx + 1)] : chapters;
  for (const ch of forward) {
    const n = Number(ch.n) || 1;
    if (proseByN.has(n)) continue;
    const plan = plans[formatChapterKey(n)];
    const chTitle = ch.title?.trim() || `Chapter ${n}`;
    const candidate = cleanText(plan?.plan || plan?.scenes?.[0] || plan?.lines?.[0] || ch.summary || '', 110, sources);
    if (candidate) return { kind: 'planned', n, chapterTitle: chTitle, text: candidate };
  }
  for (const ch of forward) {
    const n = Number(ch.n) || 1;
    if (proseByN.has(n)) continue;
    const chTitle = ch.title?.trim() || `Chapter ${n}`;
    return { kind: 'empty', n, chapterTitle: chTitle, text: chTitle };
  }
  return null;
}

function askedWho(r) {
  if (Array.isArray(r?.agents) && r.agents.length > 1) {
    return r.agents.map((a) => AGENT_LABEL[a] || a).join(' & ');
  }
  return AGENT_LABEL[r?.agent] || r?.agent || 'Agent';
}

export function pickRecentWorkChange({ msId, stoppedN, asked, suggestions, latestCh, latestPlan, nowMs, sources = null }) {
  for (const r of asked || []) {
    if (r.state !== 'running') continue;
    const who = askedWho(r), n = Number(r.about?.n) || stoppedN;
    const many = Array.isArray(r.agents) && r.agents.length > 1;
    const atMs = Date.parse(r.asked || r.at || '') || nowMs;
    return { kind: 'running', who, many, agent: r.agent || null, n, id: r.id || null, text: cleanText(r.ask || '', 84, sources), atMs, at: new Date(atMs).toISOString() };
  }
  const candidates = [];
  for (const s of (suggestions || []).slice(0, 6)) {
    const isWord = /word|docx/i.test(String(s.from || s.source || s.by || s.agent || ''));
    const who = isWord ? 'Word' : (AGENT_LABEL[s.agent] || s.by || s.author || 'Edit');
    const n = Number(s.chapter ?? s.n) || stoppedN;
    const body = cleanText(s.why || s.reason || s.comment || s.instead || s.words || '', 84, sources);
    const atMs = Date.parse(s.date || '') || 0;
    if (body) candidates.push({ kind: 'suggestion', who, agent: isWord ? null : (s.agent || null), n, id: s.id || null, text: body, atMs, at: atMs ? new Date(atMs).toISOString() : '' });
  }
  for (const r of asked || []) {
    if (r.state !== 'done' && r.state !== 'stopped') continue;
    const who = askedWho(r), n = Number(r.about?.n) || stoppedN;
    const atMs = Date.parse(r.ended || r.asked || r.at || '') || 0;
    const partSays = Array.isArray(r.parts) ? r.parts.map((p) => cleanText(p?.say || '', 84, sources)).filter(Boolean) : [];
    const say = cleanText(r.say || '', 84, sources) || cleanText(partSays.join(' · '), 84, sources);
    const changeCount = Array.isArray(r.changes) ? r.changes.length : 0;
    const ask = cleanText(r.ask || '', 84, sources);
    if (say) {
      candidates.push({ kind: 'asked', who, agent: r.agent || null, n, id: r.id || null, answered: true, text: say, atMs, at: atMs ? new Date(atMs).toISOString() : '' });
    } else if (changeCount > 0) {
      candidates.push({ kind: 'asked', who, agent: r.agent || null, n, id: r.id || null, answered: true, text: changeCount === 1 ? '1 change in the draft' : `${changeCount} changes in the draft`, atMs, at: atMs ? new Date(atMs).toISOString() : '' });
    } else if (ask) {
      candidates.push({ kind: 'asked', who, agent: r.agent || null, n, id: r.id || null, answered: false, text: ask, atMs, at: atMs ? new Date(atMs).toISOString() : '' });
    }
  }
  if (latestCh && latestCh.atMs > 0) {
    candidates.push({ kind: 'chapter', n: latestCh.n, label: latestCh.title || `Chapter ${latestCh.n}`, atMs: latestCh.atMs, at: new Date(latestCh.atMs).toISOString() });
  }
  if (latestPlan && latestPlan.atMs > 0) {
    candidates.push({ kind: 'plan', n: latestPlan.n, label: latestPlan.title || `Chapter ${latestPlan.n}`, atMs: latestPlan.atMs, at: new Date(latestPlan.atMs).toISOString() });
  }
  candidates.sort((a, b) => (b.atMs - a.atMs) || Number(a.kind === 'chapter') - Number(b.kind === 'chapter'));
  return candidates[0] || null;
}

async function readWorkSummary(archiveDir, msId, allNotes, nowMs, savedN = null, getSources = null) {
  const msPath = manuscriptDir(archiveDir, msId);
  const metaFile = manuscriptMetaPath(archiveDir, msId);
  const [meta, metaStat] = await Promise.all([
    readJsonIfExists(metaFile),
    fs.stat(metaFile).catch(() => null),
  ]);
  if (!meta || typeof meta !== 'object') return null;

  const [belongs, plansRes, cast, suggestions, asked] = await Promise.all([
    novelOf(archiveDir, msId, allNotes).catch(() => ({ id: msId, title: meta.title || 'Untitled', folders: [], showFirst: false, guessed: true })),
    listPlans(archiveDir, msId).catch(() => ({ plans: {} })),
    castFor(archiveDir, msId, { now: false }).catch(() => null),
    listSuggestions(archiveDir, msId).catch(() => []),
    listAsked(archiveDir, msId).catch(() => []),
  ]);
  const plans = plansRes?.plans || {}, chapters = Array.isArray(meta.chapters) ? meta.chapters : [];
  let latestDraftCh = null, latestDraftText = '', latestDraftMs = -1;
  let latestEditedCh = null, latestEditedPlan = null;
  let latestDate = String(meta.lastEdited || meta.updated || meta.started || '');
  let maxFileMtimeMs = metaStat?.mtimeMs || 0;
  let maxPlanMtimeMs = 0;
  let maxChMs = 0;
  let totalWords = 0;
  const gatherings = [], proseByN = new Map();

  const rawProseByN = new Map();
  let anyCite = false;
  for (let i = 0; i < chapters.length; i++) {
    const ch = chapters[i], n = Number(ch.n) || i + 1, plan = plans[formatChapterKey(n)] || null;
    let w = Number(ch.words || 0), prose = '', chMtimeMs = 0;
    if (typeof ch.file === 'string' && ch.file) {
      const chPath = safeResolve(msPath, ch.file);
      const [raw, st] = await Promise.all([
        fs.readFile(chPath, 'utf8').catch(() => ''),
        fs.stat(chPath).catch(() => null),
      ]);
      prose = raw;
      chMtimeMs = st?.mtimeMs || 0;
      if (chMtimeMs > maxFileMtimeMs) maxFileMtimeMs = chMtimeMs;
      if (prose && !w) w = wordsIn(prose);
    }
    if (plan?.file) {
      const pStat = await fs.stat(safeResolve(msPath, 'plans', plan.file)).catch(() => null);
      if (pStat?.mtimeMs > maxFileMtimeMs) maxFileMtimeMs = pStat.mtimeMs;
      if (pStat?.mtimeMs > maxPlanMtimeMs) {
        maxPlanMtimeMs = pStat.mtimeMs;
        latestEditedPlan = { n, title: ch.title || `Chapter ${i + 1}`, atMs: pStat.mtimeMs };
      }
    }
    if (prose.trim()) proseByN.set(n, prose);
    rawProseByN.set(n, { ch, n, plan, w, prose, i });
    if (
      prose.includes('@') ||
      String(plan?.plan || '').includes('@') ||
      String(ch.summary || '').includes('@') ||
      (plan?.scenes || []).some((s) => String(s || '').includes('@')) ||
      (plan?.questions || []).some((q) => String(q || '').includes('@')) ||
      (plan?.lines || []).some((l) => String(l || '').includes('@'))
    ) anyCite = true;
    totalWords += w;
    const chDate = String(ch.lastEdited || '');
    const chMs = momentOf(chDate, chMtimeMs);
    if (chMs > maxChMs) {
      maxChMs = chMs;
      latestEditedCh = { n, title: ch.title || `Chapter ${i + 1}`, atMs: chMs };
    }
    if (chDate > latestDate) latestDate = chDate;
    if (w > 0 && prose.trim() && (!latestDraftCh || chMs >= latestDraftMs)) {
      latestDraftCh = { ...ch, n, words: w };
      latestDraftText = prose;
      latestDraftMs = chMs;
    }
  }

  if (
    !anyCite && (
      (suggestions || []).slice(0, 6).some((s) => String(s.why || s.reason || s.comment || s.instead || s.words || '').includes('@')) ||
      (asked || []).some((r) => String(r.ask || r.say || '').includes('@') || (r.parts || []).some((p) => String(p?.say || '').includes('@')))
    )
  ) anyCite = true;
  const sources = anyCite && getSources ? await getSources() : null;
  const cleanTextWithSources = (raw, maxLen = 280) => cleanText(raw, maxLen, sources);
  const cleanFormattedWithSources = (raw, maxLen = 280) => cleanFormatted(raw, maxLen, sources);
  for (const { ch, n, plan, w, prose, i } of rawProseByN.values()) {
    const form = formOf({ ...ch, words: w }, plan), { preview, previewKind } = previewOf(prose, plan, ch.summary, sources);
    gatherings.push({ n, index: i + 1, title: ch.title || '', form, words: w, scenesCount: plan?.scenes?.length || 0, thick: form === 'draft' ? draftThickness(w) : 0, preview, previewKind });
  }

  const lastEditedMs = Math.max(momentOf(latestDate, maxFileMtimeMs), maxChMs, maxPlanMtimeMs);
  const lastEditedAt = lastEditedMs > 0 ? new Date(lastEditedMs).toISOString() : '';
  const planDay = maxPlanMtimeMs > 0 && maxPlanMtimeMs === lastEditedMs ? todayIso(new Date(maxPlanMtimeMs)) : '';
  const lastEdited = planDay && planDay > latestDate ? planDay : (latestDate || (lastEditedMs > 0 ? todayIso(new Date(lastEditedMs)) : String(meta.started || '')));

  const savedCh = savedN != null ? chapters.find((c) => Number(c.n) === Number(savedN)) || null : null;
  const stoppedCh = savedCh || latestDraftCh || chapters[0] || null;
  const stoppedN = stoppedCh ? Number(stoppedCh.n) || 1 : 1;
  const stoppedIdx = chapters.findIndex((c) => Number(c.n) === stoppedN);
  const stoppedTitle = stoppedCh?.title || (stoppedCh ? `Chapter ${Math.max(1, stoppedIdx + 1)}` : '');
  const chosenProse = proseByN.get(stoppedN) || (savedCh ? '' : latestDraftText);
  let lastPage = lastPageExcerpt(chosenProse, 420, cleanTextWithSources), lastPageFormatted = lastPageExcerpt(chosenProse, 420, cleanFormattedWithSources), lastPageKind = 'prose';
  if (!lastPage.length && latestDraftText && !savedCh) {
    lastPage = lastPageExcerpt(latestDraftText, 420, cleanTextWithSources);
    lastPageFormatted = lastPageExcerpt(latestDraftText, 420, cleanFormattedWithSources);
  }
  if (!lastPage.length) {
    const ordered = savedCh ? [savedCh, ...chapters.filter((c) => c !== savedCh)] : chapters;
    for (const ch of ordered) {
      const p = plans[formatChapterKey(Number(ch.n) || 1)];
      const candidate = p?.questions?.[0] || p?.plan || p?.scenes?.[0] || p?.lines?.[0] || ch.summary || '';
      if (candidate) { lastPage = [cleanTextWithSources(candidate, 240)]; lastPageFormatted = [cleanFormattedWithSources(candidate, 240)]; lastPageKind = 'thought'; break; }
    }
  }

  const nextOpen = findNextOpen(chapters, proseByN, plans, stoppedN, sources);
  const recentChange = pickRecentWorkChange({ msId, stoppedN, asked, suggestions, latestCh: latestEditedCh, latestPlan: latestEditedPlan, nowMs, sources });

  return {
    id: msId, title: meta.title || 'Untitled', kind: meta.kind || 'novel',
    words: totalWords || Number(meta.words || 0), targetWords: Number(meta.targetWords || 0) || null,
    chapterCount: chapters.length, draftedCount: gatherings.filter((g) => g.form === 'draft').length,
    plannedCount: gatherings.filter((g) => g.form === 'plan').length, thoughtCount: gatherings.filter((g) => g.form === 'thought').length,
    gatherings, strands: collectStrands(gatherings, plans, cast, proseByN), lastPage, lastPageFormatted, lastPageKind, stoppedN, stoppedTitle,
    nextOpen, recentChange,
    lastEdited, lastEditedAt, lastEditedMs, stage: stageOfWork({ ...meta, lastEdited }, lastEditedMs, nowMs),
    folders: belongs.folders || [], guessedFolder: Boolean(belongs.guessed),
  };
}

/** Group manuscripts into Projects across all shared belongs.json folders (single binding). */
export async function listStudioProjects(archiveDir, { now = Date.now(), places = null, lastId = null } = {}) {
  const entries = await listDirSafe(safeResolve(archiveDir, 'manuscripts'));
  const msIds = entries.filter((e) => e.isDirectory() && isManuscriptId(e.name)).map((e) => e.name);
  const allNotes = await projectNotes(archiveDir).catch(() => []);
  const placeMap = places instanceof Map ? places : new Map();
  let sourcesPromise = null;
  const getSources = () => (sourcesPromise ||= getCachedSourcesMap(archiveDir).then((r) => buildSourceIndex(r?.sourceMap)).catch(() => null));
  const works = (await Promise.all(msIds.map((id) => readWorkSummary(archiveDir, id, allNotes, now, placeMap.get(id) ?? null, getSources)))).filter(Boolean);

  // Union-find across all folders in belongs.json so works sharing any folder group regardless of folder order
  const parent = works.map((_, i) => i);
  const find = (i) => (parent[i] === i ? i : (parent[i] = find(parent[i])));
  const union = (a, b) => { const ra = find(a), rb = find(b); if (ra !== rb) parent[rb] = ra; };
  const ownerByFolder = new Map();
  works.forEach((w, i) => {
    for (const f of w.folders) {
      const k = f.toLowerCase();
      if (ownerByFolder.has(k)) union(ownerByFolder.get(k), i);
      else ownerByFolder.set(k, i);
    }
  });

  const groups = new Map();
  works.forEach((w, i) => {
    const r = find(i);
    if (!groups.has(r)) groups.set(r, { works: [], folders: [], folderHits: new Map() });
    const g = groups.get(r);
    g.works.push(w);
    for (const f of w.folders) {
      const k = f.toLowerCase();
      if (!g.folderHits.has(k)) { g.folders.push(f); g.folderHits.set(k, { name: f, hits: 0 }); }
      g.folderHits.get(k).hits++;
    }
  });

  const projects = [];
  const claimedFolders = new Set();
  for (const g of groups.values()) {
    const lastWork = lastId ? g.works.find((w) => w.id === lastId) : null;
    const chosen = lastWork || [...g.works].sort((a, b) => (b.lastEditedMs - a.lastEditedMs) || b.words - a.words)[0];
    g.works.sort((a, b) => workOrderKey(a).localeCompare(workOrderKey(b), undefined, { numeric: true }));
    const topFolder = [...g.folderHits.values()].sort((a, b) => b.hits - a.hits)[0]?.name || chosen.folders[0] || null;
    const primaryFolder = topFolder || null;
    const title = g.works.length === 1 ? chosen.title : (primaryFolder ? primaryFolder.split('/').pop() : chosen.title);
    const key = primaryFolder ? `folder:${primaryFolder.toLowerCase()}` : `work:${chosen.id}`;
    for (const f of g.folders) {
      claimedFolders.add(f.toLowerCase());
      const topSeg = f.split('/')[0]?.toLowerCase();
      if (topSeg) claimedFolders.add(topSeg);
    }
    const projNotes = g.folders.length ? allNotes.filter((n) => inFolders(n.path, g.folders)) : [];
    const oldPaperCount = projNotes.filter((n) => isOldPaper(n.path, g.folders)).length;
    const livingNotes = projNotes.filter((n) => !isOldPaper(n.path, g.folders)).sort((a, b) => (Number(b.mtime_ms) || 0) - (Number(a.mtime_ms) || 0));
    const livingNoteCount = livingNotes.length;
    const noteCount = projNotes.length;
    const newestNote = livingNotes[0] || null;
    const noteChange = newestNote && (Number(newestNote.mtime_ms) || 0) > 0
      ? { kind: 'note', label: newestNote.title || newestNote.path.split('/').pop().replace(/\.md$/i, ''), path: newestNote.path, atMs: Number(newestNote.mtime_ms), at: new Date(Number(newestNote.mtime_ms)).toISOString() }
      : null;
    const workChange = chosen.recentChange || null;
    const recentChange = workChange?.kind === 'running'
      ? workChange
      : (noteChange && (!workChange || noteChange.atMs > (workChange.atMs || 0)) ? noteChange : workChange);
    const totalWords = g.works.reduce((s, w) => s + w.words, 0), totalChapters = g.works.reduce((s, w) => s + w.chapterCount, 0);
    const stage = g.works.some((w) => w.stage === 'active') ? 'active' : g.works.every((w) => w.stage === 'finished') ? 'finished' : 'resting';
    projects.push({
      id: chosen.id, chosenWorkId: chosen.id, notesOnly: false, isLast: Boolean(lastWork), key, title, folder: primaryFolder, folders: g.folders,
      noteCount, livingNoteCount, oldPaperCount, totalWords, totalChapters, stage,
      recentChange, recentNoteChange: noteChange,
      lastEdited: chosen.lastEdited, lastEditedAt: chosen.lastEditedAt, lastEditedMs: chosen.lastEditedMs,
      leadWork: chosen, works: g.works,
    });
  }

  // Notes-only projects: unclaimed top-level note folders that already hold a living-core structure (characters, world, plot, ...)
  const byTop = new Map();
  for (const n of allNotes) {
    const seg = String(n.folder || '').split('/').filter(Boolean)[0];
    if (!seg || claimedFolders.has(seg.toLowerCase())) continue;
    const k = seg.toLowerCase();
    if (!byTop.has(k)) byTop.set(k, { folder: seg, notes: [] });
    byTop.get(k).notes.push(n);
  }
  for (const { folder, notes } of byTop.values()) {
    const hasCore = notes.some((n) => isLivingCore(n.path, [folder]));
    if (!hasCore) continue;
    const oldPaperCount = notes.filter((n) => isOldPaper(n.path, [folder])).length;
    const livingNotes = notes.filter((n) => !isOldPaper(n.path, [folder])).sort((a, b) => (Number(b.mtime_ms) || 0) - (Number(a.mtime_ms) || 0));
    const rawFirstThought = livingNotes[0]?.opening || livingNotes[0]?.title || notes[0]?.opening || notes[0]?.title || '';
    const noteSources = String(rawFirstThought).includes('@') ? await getSources() : null;
    const firstThought = cleanText(rawFirstThought, 200, noteSources);
    const lastEditedMs = notes.reduce((best, n) => {
      const t = Number(n.mtime_ms) || 0;
      return t > best ? t : best;
    }, 0);
    const lastEditedAt = lastEditedMs > 0 ? new Date(lastEditedMs).toISOString() : '';
    const lastEdited = lastEditedMs > 0 ? todayIso(new Date(lastEditedMs)) : '';
    const newestNote = livingNotes[0] || notes[0] || null;
    const recentChange = newestNote && (Number(newestNote.mtime_ms) || 0) > 0
      ? { kind: 'note', label: newestNote.title || newestNote.path.split('/').pop().replace(/\.md$/i, ''), path: newestNote.path, atMs: Number(newestNote.mtime_ms), at: new Date(Number(newestNote.mtime_ms)).toISOString() }
      : null;
    const leadWork = {
      id: null, title: folder, kind: 'novel', words: 0, targetWords: null, chapterCount: 0,
      draftedCount: 0, plannedCount: 0, thoughtCount: 1, gatherings: [], strands: [],
      lastPage: firstThought ? [firstThought] : [], lastPageFormatted: firstThought ? [firstThought] : [], lastPageKind: 'thought',
      stoppedN: 1, stoppedTitle: '', nextOpen: null, recentChange, lastEdited, lastEditedAt, lastEditedMs, stage: 'active', folders: [folder], guessedFolder: false,
    };
    projects.push({
      id: null, chosenWorkId: null, notesOnly: true, isLast: false, key: `folder:${folder.toLowerCase()}`,
      title: folder, folder, folders: [folder], noteCount: notes.length,
      livingNoteCount: livingNotes.length, oldPaperCount, totalWords: 0, totalChapters: 0,
      stage: 'active', recentChange, recentNoteChange: recentChange, lastEdited, lastEditedAt, lastEditedMs, leadWork, works: [],
    });
  }

  const stageRank = { active: 0, resting: 1, finished: 2 };
  projects.sort((a, b) => (stageRank[a.stage] ?? 1) - (stageRank[b.stage] ?? 1) || (Number(b.isLast && b.stage === 'active') - Number(a.isLast && a.stage === 'active')) || (b.lastEditedMs - a.lastEditedMs) || Number(a.notesOnly) - Number(b.notesOnly) || b.totalWords - a.totalWords || a.title.localeCompare(b.title));
  return { projects, totalWorks: works.length };
}
