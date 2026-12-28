// Studio Projects: groups works and shared note folders via belongs.json (single binding) for #studio/projects.
import fs from 'node:fs/promises';
import { readJsonIfExists, safeResolve } from '../fs-atomic.mjs';
import { wordsIn } from '../../ui/studio/count.js';
import { castFor } from '../people/index.mjs';
import { projectNotes } from '../notes/store.mjs';
import { inFolders, isLivingCore, isOldPaper, novelOf } from '../team/novel.mjs';
import { formatChapterKey, isManuscriptId, listDirSafe, manuscriptDir, manuscriptMetaPath } from './paths.mjs';
import { listPlans } from './plans.mjs';

const RESTING_DAYS = 45;
const STOP_WORDS = new Set(['The', 'And', 'But', 'Who', 'What', 'When', 'Where', 'Does', 'Chapter', 'Act', 'Part', 'Low', 'Water', 'Winter', 'Spring', 'White', 'Ground', 'Rain', 'Salt', 'Third', 'North', 'October', 'Monday', 'Every', 'Memory', 'Compare', 'Commissioners', 'Michaelmas', 'Easter']);

function cleanText(raw, maxLen = 280) {
  const s = String(raw || '').replace(/<!--[\s\S]*?(?:-->|$)/g, '').replace(/\[\^[^\]]*\]/g, '').replace(/!\[[^\]]*\]\([^)]*\)/g, '')
    .replace(/\[\[([^\]|]+)\|([^\]]+)\]\]/g, '$2').replace(/\[\[([^\]]+)\]\]/g, '$1').replace(/^#{1,6}[ \t]+/gm, '')
    .replace(/^>[ \t]?/gm, '').replace(/[*_`~]/g, '').replace(/\s+/g, ' ').trim();
  if (!s || s.length <= maxLen) return s;
  return s.slice(0, maxLen).replace(/\s+\S*$/, '').trim() || s.slice(0, maxLen).trim();
}

function lastPageExcerpt(prose, maxChars = 420) {
  const paras = String(prose || '').replace(/\r\n?/g, '\n').split(/\n{2,}/).map((p) => cleanText(p, Infinity)).filter(Boolean);
  if (!paras.length) return [];
  const chosen = [];
  for (let i = paras.length - 1, total = 0; i >= 0; i--) {
    if (chosen.length && total + paras[i].length + 2 > maxChars) break;
    chosen.unshift(paras[i]);
    total += paras[i].length + 2;
    if (chosen.length >= 3 || total >= maxChars) break;
  }
  if (chosen.length === 1 && chosen[0].length > maxChars) {
    const tail = chosen[0], sentences = tail.match(/[^.!?]+(?:[.!?]+|$)/g)?.map((s) => s.trim()).filter(Boolean) || [tail], kept = [];
    for (let i = sentences.length - 1, len = 0; i >= 0; i--) {
      if (kept.length && len + sentences[i].length + 1 > maxChars) break;
      kept.unshift(sentences[i]);
      len += sentences[i].length + 1;
      if (len >= maxChars) break;
    }
    const joined = kept.join(' ');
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

function previewOf(prose, plan, summary) {
  const p = cleanText(prose, 280);
  if (p) return { preview: p, previewKind: 'prose' };
  const pl = cleanText(plan?.plan, 260);
  if (pl) return { preview: pl, previewKind: 'plan' };
  if (plan?.scenes?.length) return { preview: cleanText(plan.scenes.slice(0, 4).join(' · '), 240), previewKind: 'plan' };
  if (plan?.questions?.length) return { preview: cleanText(plan.questions[0], 240), previewKind: 'thought' };
  if (plan?.lines?.length) return { preview: cleanText(plan.lines[0], 240), previewKind: 'plan' };
  if (summary?.trim()) return { preview: cleanText(summary, 240), previewKind: 'plan' };
  return { preview: '', previewKind: 'empty' };
}

function stageOfWork(meta, nowMs) {
  const explicit = String(meta.stage || meta.state || meta.status || '').toLowerCase();
  if (explicit === 'active') return 'active';
  if (explicit === 'finished' || explicit === 'complete' || explicit === 'done' || meta.finished === true) return 'finished';
  if (explicit === 'resting' || explicit === 'paused' || explicit === 'archived' || meta.resting === true) return 'resting';
  const t = Date.parse(String(meta.lastEdited || meta.updated || meta.started || ''));
  return Number.isFinite(t) && (nowMs - t) / 86_400_000 > RESTING_DAYS ? 'resting' : 'active';
}

const workOrderKey = (w) => {
  const rank = w.kind === 'novel' || w.kind === 'book' ? 0 : w.kind === 'stories' || w.kind === 'essay' || w.kind === 'essays' ? 1 : w.kind === 'film' || w.kind === 'screenplay' ? 2 : 3;
  return `${rank}:${String(w.title || '').toLowerCase()}`;
};

function collectStrands(gatherings, plans, cast) {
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
  const byName = new Map();
  for (let i = 0; i < gatherings.length; i++) {
    const p = plans[formatChapterKey(gatherings[i].n)];
    const txt = [p?.plan || '', ...(p?.scenes || []), ...(p?.questions || [])].join(' ');
    for (const m of txt.matchAll(/\b([A-Z][a-z]{2,16})\b/g)) {
      if (STOP_WORDS.has(m[1])) continue;
      if (!byName.has(m[1])) byName.set(m[1], new Set());
      byName.get(m[1]).add(i);
    }
  }
  return [...byName.entries()].map(([name, set]) => ({ name, stops: [...set].sort((a, b) => a - b) }))
    .filter((s) => s.stops.length >= 1).sort((a, b) => b.stops.length - a.stops.length).slice(0, 3);
}

async function readWorkSummary(archiveDir, msId, allNotes, nowMs, savedN = null) {
  const msPath = manuscriptDir(archiveDir, msId);
  const meta = await readJsonIfExists(manuscriptMetaPath(archiveDir, msId));
  if (!meta || typeof meta !== 'object') return null;

  const [belongs, plansRes, cast] = await Promise.all([
    novelOf(archiveDir, msId, allNotes).catch(() => ({ id: msId, title: meta.title || 'Untitled', folders: [], showFirst: false, guessed: true })),
    listPlans(archiveDir, msId).catch(() => ({ plans: {} })),
    castFor(archiveDir, msId, { now: false }).catch(() => null),
  ]);
  const plans = plansRes?.plans || {}, chapters = Array.isArray(meta.chapters) ? meta.chapters : [];
  let latestDraftCh = null, latestDraftText = '', latestDate = String(meta.lastEdited || meta.started || ''), totalWords = 0;
  const gatherings = [], proseByN = new Map();

  for (let i = 0; i < chapters.length; i++) {
    const ch = chapters[i], n = Number(ch.n) || i + 1, plan = plans[formatChapterKey(n)] || null;
    let w = Number(ch.words || 0), prose = '';
    if (typeof ch.file === 'string' && ch.file) {
      prose = await fs.readFile(safeResolve(msPath, ch.file), 'utf8').catch(() => '');
      if (prose && !w) w = wordsIn(prose);
    }
    if (prose.trim()) proseByN.set(n, prose);
    totalWords += w;
    const form = formOf({ ...ch, words: w }, plan), { preview, previewKind } = previewOf(prose, plan, ch.summary);
    const chDate = String(ch.lastEdited || '');
    if (chDate > latestDate) latestDate = chDate;
    if (w > 0 && prose.trim() && (!latestDraftCh || chDate >= String(latestDraftCh.lastEdited || ''))) {
      latestDraftCh = { ...ch, n, words: w };
      latestDraftText = prose;
    }
    gatherings.push({ n, index: i + 1, title: ch.title || '', form, words: w, scenesCount: plan?.scenes?.length || 0, thick: form === 'draft' ? draftThickness(w) : 0, preview, previewKind });
  }

  const savedCh = savedN != null ? chapters.find((c) => Number(c.n) === Number(savedN)) || null : null;
  const stoppedCh = savedCh || latestDraftCh || chapters[0] || null;
  const stoppedN = stoppedCh ? Number(stoppedCh.n) || 1 : 1;
  const stoppedIdx = chapters.findIndex((c) => Number(c.n) === stoppedN);
  const stoppedTitle = stoppedCh?.title || (stoppedCh ? `Chapter ${Math.max(1, stoppedIdx + 1)}` : '');
  const chosenProse = proseByN.get(stoppedN) || (savedCh ? '' : latestDraftText);
  let lastPage = lastPageExcerpt(chosenProse, 420), lastPageKind = 'prose';
  if (!lastPage.length && latestDraftText && !savedCh) lastPage = lastPageExcerpt(latestDraftText, 420);
  if (!lastPage.length) {
    const ordered = savedCh ? [savedCh, ...chapters.filter((c) => c !== savedCh)] : chapters;
    for (const ch of ordered) {
      const p = plans[formatChapterKey(Number(ch.n) || 1)];
      const candidate = p?.questions?.[0] || p?.plan || p?.scenes?.[0] || p?.lines?.[0] || ch.summary || '';
      if (candidate) { lastPage = [cleanText(candidate, 240)]; lastPageKind = 'thought'; break; }
    }
  }

  return {
    id: msId, title: meta.title || 'Untitled', kind: meta.kind || 'novel',
    words: totalWords || Number(meta.words || 0), targetWords: Number(meta.targetWords || 0) || null,
    chapterCount: chapters.length, draftedCount: gatherings.filter((g) => g.form === 'draft').length,
    plannedCount: gatherings.filter((g) => g.form === 'plan').length, thoughtCount: gatherings.filter((g) => g.form === 'thought').length,
    gatherings, strands: collectStrands(gatherings, plans, cast), lastPage, lastPageKind, stoppedN, stoppedTitle,
    lastEdited: latestDate || String(meta.started || ''), stage: stageOfWork({ ...meta, lastEdited: latestDate }, nowMs),
    folders: belongs.folders || [], guessedFolder: Boolean(belongs.guessed),
  };
}

/** Group manuscripts into Projects across all shared belongs.json folders (single binding). */
export async function listStudioProjects(archiveDir, { now = Date.now(), places = null } = {}) {
  const entries = await listDirSafe(safeResolve(archiveDir, 'manuscripts'));
  const msIds = entries.filter((e) => e.isDirectory() && isManuscriptId(e.name)).map((e) => e.name);
  const allNotes = await projectNotes(archiveDir).catch(() => []);
  const placeMap = places instanceof Map ? places : new Map();
  const works = (await Promise.all(msIds.map((id) => readWorkSummary(archiveDir, id, allNotes, now, placeMap.get(id) ?? null)))).filter(Boolean);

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
    const chosen = [...g.works].sort((a, b) => String(b.lastEdited).localeCompare(String(a.lastEdited)) || b.words - a.words)[0];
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
    const livingNoteCount = projNotes.length - oldPaperCount;
    const noteCount = projNotes.length;
    const totalWords = g.works.reduce((s, w) => s + w.words, 0), totalChapters = g.works.reduce((s, w) => s + w.chapterCount, 0);
    const stage = g.works.some((w) => w.stage === 'active') ? 'active' : g.works.every((w) => w.stage === 'finished') ? 'finished' : 'resting';
    projects.push({ id: chosen.id, chosenWorkId: chosen.id, notesOnly: false, key, title, folder: primaryFolder, folders: g.folders, noteCount, livingNoteCount, oldPaperCount, totalWords, totalChapters, stage, lastEdited: chosen.lastEdited, leadWork: chosen, works: g.works });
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
    const livingNotes = notes.filter((n) => !isOldPaper(n.path, [folder]));
    const firstThought = cleanText(livingNotes[0]?.opening || livingNotes[0]?.title || notes[0]?.opening || notes[0]?.title || '', 200);
    const lastEdited = notes.reduce((best, n) => {
      const d = n.mtime_ms ? new Date(n.mtime_ms).toISOString().slice(0, 10) : '';
      return d > best ? d : best;
    }, '');
    const leadWork = {
      id: null, title: folder, kind: 'novel', words: 0, targetWords: null, chapterCount: 0,
      draftedCount: 0, plannedCount: 0, thoughtCount: 1, gatherings: [], strands: [],
      lastPage: firstThought ? [firstThought] : [], lastPageKind: 'thought',
      stoppedN: 1, stoppedTitle: '', lastEdited, stage: 'active', folders: [folder], guessedFolder: false,
    };
    projects.push({
      id: null, chosenWorkId: null, notesOnly: true, key: `folder:${folder.toLowerCase()}`,
      title: folder, folder, folders: [folder], noteCount: notes.length,
      livingNoteCount: livingNotes.length, oldPaperCount, totalWords: 0, totalChapters: 0,
      stage: 'active', lastEdited, leadWork, works: [],
    });
  }

  const stageRank = { active: 0, resting: 1, finished: 2 };
  projects.sort((a, b) => (stageRank[a.stage] ?? 1) - (stageRank[b.stage] ?? 1) || String(b.lastEdited).localeCompare(String(a.lastEdited)) || Number(a.notesOnly) - Number(b.notesOnly) || b.totalWords - a.totalWords || a.title.localeCompare(b.title));
  return { projects, totalWorks: works.length };
}
