// Plain-file chapter plans beside the draft: manuscripts/<ms-id>/plans/<nn>-<slug>.md.
// A person can read and edit them without the app; moving a chapter keeps its number and its plan.
import fs from 'node:fs/promises';
import path from 'node:path';
import {
  atomicWriteFile,
  ensureDir,
  moveToTrash,
  readJsonIfExists,
  safeResolve,
} from '../fs-atomic.mjs';
import { httpError } from '../http.mjs';
import { wordsIn } from '../../ui/studio/count.js';
import {
  assertManuscriptId,
  assertPlainObject,
  assertValidUnicode,
  chapterFileName,
  EMPTY_REV,
  formatChapterKey,
  hashBytes,
  listDirSafe,
  manuscriptDir,
  manuscriptMetaPath,
  parseChapterN,
  withManuscriptLock,
} from './paths.mjs';

export const PLAN_STATUSES = ['thought', 'planned', 'drafted', 'revised'];
const STATUS_SET = new Set(PLAN_STATUSES);
const MAX_ITEMS = 200;
const PLANS_DIR = 'plans';
const KNOWN_HEADINGS = { scenes: 'scenes', lines: 'lines', open: 'questions' };

const plansDir = (archiveDir, msId) => safeResolve(manuscriptDir(archiveDir, msId), PLANS_DIR);

async function requireMeta(archiveDir, msId) {
  const meta = await readJsonIfExists(manuscriptMetaPath(archiveDir, msId));
  if (!meta) throw httpError(404, `Manuscript "${msId}" not found.`);
  return meta;
}

function planNumberOf(fileName) {
  const m = /^(\d+)(?:-[^.]+)?\.md$/i.exec(fileName);
  if (!m) return null;
  const n = Number(m[1]);
  return Number.isInteger(n) && n >= 1 ? n : null;
}

function cleanList(raw, label) {
  if (raw === undefined) return undefined;
  if (!Array.isArray(raw)) throw httpError(400, `${label} must be a list of lines.`);
  if (raw.length > MAX_ITEMS) throw httpError(400, `${label} has too many items.`);
  const out = [];
  for (let i = 0; i < raw.length; i++) {
    if (typeof raw[i] !== 'string') throw httpError(400, `${label}[${i}] must be a string.`);
    assertValidUnicode(raw[i], `${label}[${i}]`);
    const line = raw[i].replace(/\r?\n/g, ' ').trim();
    if (line) out.push(line);
  }
  return out;
}

/** Parses a plain Markdown chapter plan into its structured fields, preserving any extra text. */
export function parsePlan(raw) {
  const text = String(raw || '').replace(/\r\n?/g, '\n');
  let body = text;
  let status = '';
  const extraFront = [];

  const fm = /^---[ \t]*\n([\s\S]*?)\n---[ \t]*(?:\n|$)/.exec(text);
  if (fm) {
    body = text.slice(fm[0].length);
    for (const line of fm[1].split('\n')) {
      const m = /^status\s*:\s*(.*)$/i.exec(line.trim());
      if (m) {
        const val = m[1].trim().toLowerCase();
        if (STATUS_SET.has(val)) status = val;
      } else if (line.trim()) {
        extraFront.push(line);
      }
    }
  }

  const parts = { plan: [], scenes: [], lines: [], questions: [] };
  const extraSections = [];
  let bucket = 'plan';
  let extra = null;

  for (const line of body.split('\n')) {
    const h = /^##[ \t]+(.+?)[ \t]*#*$/.exec(line);
    if (h) {
      const key = KNOWN_HEADINGS[h[1].trim().toLowerCase()];
      if (key) {
        bucket = key;
        extra = null;
      } else {
        bucket = 'extra';
        extra = { heading: line, body: [] };
        extraSections.push(extra);
      }
      continue;
    }
    if (bucket === 'extra' && extra) {
      extra.body.push(line);
    } else if (bucket === 'plan') {
      parts.plan.push(line);
    } else {
      const trimmed = line.trim();
      if (!trimmed) continue;
      if (bucket === 'lines') {
        parts.lines.push(trimmed.replace(/^(?:>\s*|[-*+]\s+)/, '').trim());
      } else {
        parts[bucket].push(trimmed.replace(/^[-*+]\s+/, '').trim());
      }
    }
  }

  return {
    status,
    plan: parts.plan.join('\n').trim(),
    scenes: parts.scenes.filter(Boolean),
    lines: parts.lines.filter(Boolean),
    questions: parts.questions.filter(Boolean),
    extraFront,
    extraSections,
  };
}

/** Formats a chapter plan as clean, readable Markdown. Returns '' when everything is empty. */
export function formatPlan({
  status = '',
  plan = '',
  scenes = [],
  lines = [],
  questions = [],
  extraFront = [],
  extraSections = [],
} = {}) {
  const blocks = [];
  const front = [];
  if (status && STATUS_SET.has(status)) front.push(`status: ${status}`);
  for (const f of extraFront) if (f.trim()) front.push(f);
  if (front.length) blocks.push(`---\n${front.join('\n')}\n---`);

  const trimmedPlan = String(plan || '').replace(/\r\n?/g, '\n').trim();
  if (trimmedPlan) blocks.push(trimmedPlan);

  const sc = scenes.map((s) => s.trim()).filter(Boolean);
  if (sc.length) blocks.push(`## Scenes\n${sc.map((s) => `- ${s}`).join('\n')}`);

  const ln = lines.map((s) => s.trim()).filter(Boolean);
  if (ln.length) blocks.push(`## Lines\n${ln.map((s) => `> ${s}`).join('\n')}`);

  const qs = questions.map((s) => s.trim()).filter(Boolean);
  if (qs.length) blocks.push(`## Open\n${qs.map((s) => `- ${s}`).join('\n')}`);

  for (const sec of extraSections) {
    const rest = sec.body.join('\n').trim();
    blocks.push(rest ? `${sec.heading}\n${rest}` : sec.heading);
  }

  return blocks.length ? `${blocks.join('\n\n')}\n` : '';
}

function summarizePlan(n, parsed, file, rev) {
  const allWords = [parsed.plan, ...parsed.scenes, ...parsed.lines, ...parsed.questions].join(' ');
  return {
    n,
    status: parsed.status,
    plan: parsed.plan,
    scenes: parsed.scenes,
    lines: parsed.lines,
    questions: parsed.questions,
    words: wordsIn(allWords),
    file,
    rev,
  };
}

async function findPlanFile(dir, n) {
  const entries = await listDirSafe(dir);
  const matches = entries
    .filter((e) => e.isFile() && planNumberOf(e.name) === n)
    .map((e) => e.name)
    .sort((a, b) => a.localeCompare(b, undefined, { numeric: true }));
  return matches[0] || null;
}

async function readPlanUnlocked(dir, n) {
  const file = await findPlanFile(dir, n);
  if (!file) return { file: null, raw: '', rev: EMPTY_REV, parsed: parsePlan('') };
  const buf = await fs.readFile(safeResolve(dir, file));
  const raw = buf.toString('utf8');
  return { file, raw, rev: hashBytes(buf), parsed: parsePlan(raw) };
}

async function writePlanUnlocked(archiveDir, msId, meta, dir, n, nextParsed, existingFile) {
  const formatted = formatPlan(nextParsed);
  if (!formatted) {
    if (existingFile) await moveToTrash(archiveDir, safeResolve(dir, existingFile));
    return summarizePlan(n, parsePlan(''), null, EMPTY_REV);
  }
  await ensureDir(dir);
  const ch = (meta.chapters || []).find((c) => Number(c.n) === n);
  const file = existingFile || chapterFileName(n, ch?.title || `Chapter ${n}`);
  const fullPath = safeResolve(dir, file);
  const buf = Buffer.from(formatted, 'utf8');
  await atomicWriteFile(fullPath, buf);
  return summarizePlan(n, parsePlan(formatted), file, hashBytes(buf));
}

export async function listPlans(archiveDir, msId) {
  assertManuscriptId(msId);
  await requireMeta(archiveDir, msId);
  const dir = plansDir(archiveDir, msId);
  const entries = await listDirSafe(dir);
  const out = {};
  const files = entries
    .filter((e) => e.isFile() && planNumberOf(e.name) !== null)
    .map((e) => ({ name: e.name, n: planNumberOf(e.name) }))
    .sort((a, b) => a.n - b.n || a.name.localeCompare(b.name));

  for (const { name, n } of files) {
    const key = formatChapterKey(n);
    if (out[key]) continue;
    const buf = await fs.readFile(safeResolve(dir, name));
    const parsed = parsePlan(buf.toString('utf8'));
    out[key] = summarizePlan(n, parsed, name, hashBytes(buf));
  }
  return { plans: out };
}

export async function savePlan(archiveDir, msId, rawN, body) {
  assertManuscriptId(msId);
  const n = parseChapterN(rawN, 'chapter number');
  assertPlainObject(body, 'Plan');

  if (body.status !== undefined && body.status !== null) {
    if (typeof body.status !== 'string' || (body.status !== '' && !STATUS_SET.has(body.status))) {
      throw httpError(400, `status must be empty or one of: ${PLAN_STATUSES.join(', ')}.`);
    }
  }
  if (body.plan !== undefined && body.plan !== null) {
    if (typeof body.plan !== 'string') throw httpError(400, 'plan must be a string.');
    assertValidUnicode(body.plan, 'plan');
  }
  const scenes = cleanList(body.scenes, 'scenes');
  const lines = cleanList(body.lines, 'lines');
  const questions = cleanList(body.questions, 'questions');
  const expectedRev = typeof body.expectedRev === 'string' ? body.expectedRev : null;

  return withManuscriptLock(archiveDir, msId, async () => {
    const meta = await requireMeta(archiveDir, msId);
    const dir = plansDir(archiveDir, msId);
    const cur = await readPlanUnlocked(dir, n);
    if (expectedRev && cur.rev !== expectedRev) {
      const err = httpError(409, 'This chapter plan changed since you opened it.');
      err.payload = {
        error: err.message,
        conflict: true,
        currentRev: cur.rev,
        plan: summarizePlan(n, cur.parsed, cur.file, cur.rev),
      };
      throw err;
    }
    const merged = {
      status: body.status !== undefined ? (body.status || '') : cur.parsed.status,
      plan: body.plan !== undefined ? (body.plan || '') : cur.parsed.plan,
      scenes: scenes !== undefined ? scenes : cur.parsed.scenes,
      lines: lines !== undefined ? lines : cur.parsed.lines,
      questions: questions !== undefined ? questions : cur.parsed.questions,
      extraFront: cur.parsed.extraFront,
      extraSections: cur.parsed.extraSections,
    };
    const saved = await writePlanUnlocked(archiveDir, msId, meta, dir, n, merged, cur.file);
    return { n, plan: saved };
  });
}

export async function movePlanScene(archiveDir, msId, body) {
  assertManuscriptId(msId);
  assertPlainObject(body, 'Move scene');
  const fromN = parseChapterN(body.fromN, 'fromN');
  const toN = parseChapterN(body.toN, 'toN');
  const index = Number(body.index);
  if (!Number.isInteger(index) || index < 0) {
    throw httpError(400, 'index must be a non-negative integer.');
  }
  const hasToIndex = body.toIndex !== undefined && body.toIndex !== null;
  const rawToIndex = hasToIndex ? Number(body.toIndex) : null;
  if (hasToIndex && (!Number.isInteger(rawToIndex) || rawToIndex < 0)) {
    throw httpError(400, 'toIndex must be a non-negative integer.');
  }

  return withManuscriptLock(archiveDir, msId, async () => {
    const meta = await requireMeta(archiveDir, msId);
    const dir = plansDir(archiveDir, msId);
    const fromCur = await readPlanUnlocked(dir, fromN);
    if (index >= fromCur.parsed.scenes.length) {
      throw httpError(400, 'That scene is not in this chapter.');
    }

    if (fromN === toN) {
      const nextScenes = [...fromCur.parsed.scenes];
      const [scene] = nextScenes.splice(index, 1);
      const insertAt = hasToIndex ? Math.min(rawToIndex, nextScenes.length) : nextScenes.length;
      nextScenes.splice(insertAt, 0, scene);
      const saved = await writePlanUnlocked(
        archiveDir, msId, meta, dir, fromN,
        { ...fromCur.parsed, scenes: nextScenes },
        fromCur.file
      );
      return {
        moved: { scene, fromN, fromIndex: index, toN, toIndex: insertAt },
        plans: { [formatChapterKey(fromN)]: saved },
      };
    }

    const toCur = await readPlanUnlocked(dir, toN);
    const fromScenes = [...fromCur.parsed.scenes];
    const [scene] = fromScenes.splice(index, 1);
    const toScenes = [...toCur.parsed.scenes];
    const insertAt = hasToIndex ? Math.min(rawToIndex, toScenes.length) : toScenes.length;
    toScenes.splice(insertAt, 0, scene);

    const savedFrom = await writePlanUnlocked(
      archiveDir, msId, meta, dir, fromN,
      { ...fromCur.parsed, scenes: fromScenes },
      fromCur.file
    );
    const savedTo = await writePlanUnlocked(
      archiveDir, msId, meta, dir, toN,
      { ...toCur.parsed, scenes: toScenes },
      toCur.file
    );
    return {
      moved: { scene, fromN, fromIndex: index, toN, toIndex: insertAt },
      plans: {
        [formatChapterKey(fromN)]: savedFrom,
        [formatChapterKey(toN)]: savedTo,
      },
    };
  });
}
