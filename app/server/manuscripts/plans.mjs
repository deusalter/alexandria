// Plain-file chapter plans beside the draft: manuscripts/<ms-id>/plans/<nn>-<slug>.md.
// A person can read and edit them without the app; moving a chapter keeps its number and its plan.
import { lstatSync, readdirSync } from 'node:fs';
import fs from 'node:fs/promises';
import {
  atomicWriteFile,
  bytesNow,
  ensureDir,
  moveToTrash,
  readJsonIfExists,
  safeResolve,
} from '../fs-atomic.mjs';
import { httpError } from '../http.mjs';
import { wordsIn } from '../../ui/studio/count.js';
import { FIRST, numberingOf } from './chapter-numbers.mjs';
import { recoverPendingPlanRenames } from './chapter-ties.mjs';
import { readOutlineOverlay, writeLinkedOutlinePlan } from './outline.mjs';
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
const KNOWN_HEADINGS = new Map([
  ['scenes', 'scenes'],
  ['lines', 'lines'],
  ['open', 'questions'],
]);
const RAW_FM_START = /^\\*---[ \t]*$/;
const ESCAPED_FM_START = /^\\(\\*---[ \t]*)$/;

const plansDir = (archiveDir, msId) => safeResolve(manuscriptDir(archiveDir, msId), PLANS_DIR);
const comparePlanNames = (a, b) => a.localeCompare(b, undefined, { numeric: true });

async function ensureSafePlansDir(dir, { forWrite = false } = {}) {
  try {
    const st = await fs.lstat(dir);
    if (st.isSymbolicLink() || !st.isDirectory()) {
      if (forWrite) throw httpError(400, 'Chapter plans folder must be a regular directory inside this archive.');
      return false;
    }
    return true;
  } catch (err) {
    if (err && err.code === 'ENOENT') return true;
    throw err;
  }
}

async function isRegularFileNoLink(fullPath) {
  try {
    const st = await fs.lstat(fullPath);
    return !st.isSymbolicLink() && st.isFile();
  } catch {
    return false;
  }
}

function isRegularFileNoLinkSync(fullPath) {
  try {
    const st = lstatSync(fullPath);
    return !st.isSymbolicLink() && st.isFile();
  } catch {
    return false;
  }
}

function headingMatch(line) {
  return /^##[ \t]+(.+?)[ \t]*#*[ \t]*$/.exec(line);
}

/** Shared heading recognizer used by both parser and escaper so whitespace rules never diverge. */
function knownHeadingOf(line) {
  const m = headingMatch(line);
  if (!m) return null;
  return KNOWN_HEADINGS.get(m[1].trim().toLowerCase()) || null;
}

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

function optionalRev(raw, label) {
  if (raw === undefined || raw === null || raw === '') return null;
  if (typeof raw !== 'string') throw httpError(400, `${label} must be a string.`);
  return raw;
}

/** Parses a plain Markdown chapter plan into its structured fields, preserving any extra text. */
export function parsePlan(raw) {
  const text = String(raw || '').replace(/\r\n?/g, '\n');
  let body = text;
  let status = '';
  let numbering = '';
  let hasRecognizedStatus = false;
  const frontLines = [];
  const extraFront = [];
  let hasFrontMatter = false;

  const fm = /^---[ \t]*\n([\s\S]*?)\n---[ \t]*(?:\n|$)/.exec(text);
  if (fm) {
    hasFrontMatter = true;
    body = text.slice(fm[0].length);
    for (const line of fm[1].split('\n')) {
      // Only interpret unindented top-level `status:` / `numbering:` lines; nested YAML stays verbatim.
      const m = /^status[ \t]*:[ \t]*(.*)$/i.exec(line);
      const nm = !m && /^numbering[ \t]*:[ \t]*(.*)$/i.exec(line);
      if (m) {
        const val = m[1].trim().toLowerCase();
        if (STATUS_SET.has(val) && !hasRecognizedStatus) {
          status = val;
          hasRecognizedStatus = true;
          frontLines.push({ kind: 'status', raw: line });
        } else {
          frontLines.push({ kind: 'custom-status', raw: line });
        }
      } else if (nm && !numbering) {
        numbering = nm[1].trim();
        frontLines.push({ kind: 'numbering', raw: line });
      } else {
        frontLines.push({ kind: 'raw', raw: line });
        if (line.trim()) extraFront.push(line);
      }
    }
  }

  const parts = { plan: [], scenes: [], lines: [], questions: [] };
  const extraSections = [];
  let bucket = 'plan';
  let extra = null;
  const bodyLines = body.split('\n');

  for (let i = 0; i < bodyLines.length; i++) {
    const line = bodyLines[i];
    const known = knownHeadingOf(line);
    if (known) {
      bucket = known;
      extra = null;
      continue;
    }
    if (bucket !== 'plan' && headingMatch(line)) {
      bucket = 'extra';
      extra = { heading: line, body: [] };
      extraSections.push(extra);
      continue;
    }

    if (bucket === 'extra' && extra) {
      extra.body.push(line);
    } else if (bucket === 'plan') {
      let outLine = line;
      if (outLine.startsWith('\\') && knownHeadingOf(outLine.slice(1).replace(/^\\+/, ''))) {
        outLine = outLine.slice(1);
      } else if (!hasFrontMatter && i === 0 && ESCAPED_FM_START.test(outLine)) {
        outLine = outLine.slice(1);
      }
      parts.plan.push(outLine);
    } else {
      const trimmed = line.trim();
      if (!trimmed) continue;
      if (bucket === 'lines') {
        parts.lines.push(trimmed.replace(/^(?:>[ \t]?|[-*+][ \t]+)/, '').trim());
      } else {
        parts[bucket].push(trimmed.replace(/^[-*+][ \t]+/, '').trim());
      }
    }
  }

  return {
    status,
    numbering,
    frontLines,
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
  numbering = '',
  frontLines = null,
  plan = '',
  scenes = [],
  lines = [],
  questions = [],
  extraFront = [],
  extraSections = [],
} = {}) {
  const blocks = [];
  const front = [];
  const validStatus = status && STATUS_SET.has(status) ? status : '';
  const validNumbering = typeof numbering === 'string' && numbering.trim() && numbering.trim() !== FIRST ? numbering.trim() : '';

  if (Array.isArray(frontLines)) {
    let emittedStatus = false;
    let emittedNumbering = false;
    for (const entry of frontLines) {
      if (entry.kind === 'status') {
        if (validStatus && !emittedStatus) {
          front.push(`status: ${validStatus}`);
          emittedStatus = true;
        }
      } else if (entry.kind === 'numbering') {
        if (validNumbering && !emittedNumbering) {
          front.push(`numbering: ${validNumbering}`);
          emittedNumbering = true;
        }
      } else if (typeof entry.raw === 'string') {
        front.push(entry.raw);
      }
    }
    if (validStatus && !emittedStatus) {
      front.unshift(`status: ${validStatus}`);
    }
    if (validNumbering && !emittedNumbering) {
      front.push(`numbering: ${validNumbering}`);
    }
  } else {
    if (validStatus) front.push(`status: ${validStatus}`);
    if (validNumbering) front.push(`numbering: ${validNumbering}`);
    for (const f of extraFront) if (f.trim()) front.push(f);
  }
  const hasContent = Boolean(
    validStatus ||
    String(plan || '').trim() ||
    scenes.some((s) => String(s || '').trim()) ||
    lines.some((s) => String(s || '').trim()) ||
    questions.some((s) => String(s || '').trim()) ||
    extraFront.some((f) => String(f || '').trim()) ||
    extraSections.length
  );
  if (!hasContent) return '';
  const hasFront = front.some((line) => line.trim());
  if (hasFront) blocks.push(`---\n${front.join('\n')}\n---`);

  const trimmedPlan = String(plan || '').replace(/\r\n?/g, '\n').trim();
  if (trimmedPlan) {
    const escapedPlan = trimmedPlan
      .split('\n')
      .map((line, i) => {
        const bare = line.replace(/^\\+/, '');
        if (knownHeadingOf(bare)) return `\\${line}`;
        if (i === 0 && !hasFront && RAW_FM_START.test(line)) return `\\${line}`;
        return line;
      })
      .join('\n');
    blocks.push(escapedPlan);
  }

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

function planConflict(n, buf, rev, file, extra = {}) {
  const err = httpError(409, 'This chapter plan changed since you opened it.');
  err.payload = {
    error: err.message,
    conflict: true,
    currentRev: rev,
    plan: summarizePlan(n, parsePlan(buf ? buf.toString('utf8') : ''), file, rev),
    ...extra,
  };
  return err;
}

async function findPlanFile(dir, n) {
  if (!(await ensureSafePlansDir(dir))) return null;
  await recoverPendingPlanRenames(dir);
  const entries = await listDirSafe(dir);
  const candidates = entries
    .filter((e) => !e.isSymbolicLink() && e.isFile() && planNumberOf(e.name) === n)
    .map((e) => e.name)
    .sort(comparePlanNames);
  for (const name of candidates) {
    if (await isRegularFileNoLink(safeResolve(dir, name))) return name;
  }
  return null;
}

async function readPlanUnlocked(dir, n) {
  const file = await findPlanFile(dir, n);
  if (!file) return { file: null, buf: null, raw: '', rev: EMPTY_REV, parsed: parsePlan('') };
  const buf = await fs.readFile(safeResolve(dir, file));
  const raw = buf.toString('utf8');
  return { file, buf, raw, rev: hashBytes(buf), parsed: parsePlan(raw) };
}

function findPlanFileSync(dir, n) {
  let entries;
  try {
    const st = lstatSync(dir);
    if (st.isSymbolicLink() || !st.isDirectory()) return null;
    entries = readdirSync(dir, { withFileTypes: true });
  } catch (err) {
    if (err && err.code === 'ENOENT') return null;
    throw err;
  }
  const matches = entries
    .filter((e) => !e.isSymbolicLink() && e.isFile() && planNumberOf(e.name) === n)
    .map((e) => e.name)
    .sort(comparePlanNames);
  for (const name of matches) {
    if (isRegularFileNoLinkSync(safeResolve(dir, name))) return name;
  }
  return null;
}

function verifyDiskUnchangedSync(dir, n, existingFile, expectedDiskRev, conflictExtra = {}) {
  if (existingFile) {
    const fullPath = safeResolve(dir, existingFile);
    const nowBuf = bytesNow(fullPath);
    const nowRev = nowBuf ? hashBytes(nowBuf) : EMPTY_REV;
    if (nowRev !== expectedDiskRev) {
      throw planConflict(n, nowBuf, nowRev, nowBuf ? existingFile : null, conflictExtra);
    }
    return;
  }
  const appeared = findPlanFileSync(dir, n);
  if (appeared) {
    const nowBuf = bytesNow(safeResolve(dir, appeared));
    if (nowBuf) {
      throw planConflict(n, nowBuf, hashBytes(nowBuf), appeared, conflictExtra);
    }
  }
}

async function writePlanUnlocked(
  archiveDir,
  meta,
  dir,
  n,
  nextParsed,
  cur,
  { conflictExtra = {}, lastLookExtra = null } = {}
) {
  await ensureSafePlansDir(dir, { forWrite: true });
  const msNum = numberingOf(meta);
  let nextNumbering = '';
  if (!cur.file) {
    // Brand-new plan created under the current numbering is tied to it.
    nextNumbering = msNum !== FIRST ? msNum : '';
  } else {
    const curNum = cur.parsed?.numbering || FIRST;
    // Preserve untied status: editing an existing plan whose numbering disagrees with the manuscript
    // must never silently promote it to match the current numbering.
    if (curNum === msNum) {
      nextNumbering = msNum !== FIRST ? msNum : '';
    } else {
      nextNumbering = cur.parsed?.numbering || 'untied';
    }
  }
  const stamped = { ...nextParsed, numbering: nextNumbering };
  // Synchronous lastLook: verifies target (and any companion file) with zero async gap before renameSync.
  const preCommitSync = () => {
    if (lastLookExtra) lastLookExtra();
    verifyDiskUnchangedSync(dir, n, cur.file, cur.rev, conflictExtra);
  };

  const formatted = formatPlan(stamped);
  if (!formatted) {
    if (cur.file) {
      await moveToTrash(archiveDir, safeResolve(dir, cur.file), { lastLook: preCommitSync });
    }
    return { plan: summarizePlan(n, parsePlan(''), null, EMPTY_REV), file: null };
  }
  await ensureDir(dir);
  await ensureSafePlansDir(dir, { forWrite: true });
  const ch = (meta.chapters || []).find((c) => Number(c.n) === n);
  const file = cur.file || chapterFileName(n, ch?.title || `Chapter ${n}`);
  const fullPath = safeResolve(dir, file);
  const buf = Buffer.from(formatted, 'utf8');
  await atomicWriteFile(fullPath, buf, null, { lastLook: preCommitSync });
  return {
    plan: summarizePlan(n, parsePlan(formatted), file, hashBytes(buf)),
    file,
  };
}

async function rollbackPlanWrite(dir, prevCur, writtenFile, writtenRev) {
  if (!writtenFile) return;
  const fullPath = safeResolve(dir, writtenFile);
  const curBuf = bytesNow(fullPath);
  // Only roll back if nobody else wrote to the destination file in the meantime.
  if (!curBuf || hashBytes(curBuf) !== writtenRev) return;

  if (prevCur.file && prevCur.buf) {
    await atomicWriteFile(fullPath, prevCur.buf, null, {
      lastLook: () => {
        const now = bytesNow(fullPath);
        if (!now || hashBytes(now) !== writtenRev) {
          throw new Error('Plan changed during rollback.');
        }
      },
    });
  } else if (!prevCur.file) {
    await fs.unlink(fullPath);
  }
}

function compositeOutlineRev(localRev, noteRev) {
  return hashBytes(Buffer.from(`${localRev || EMPTY_REV}|${noteRev || ''}`, 'utf8'));
}

function mergeOutlineIntoPlan(n, basePlan, overlay) {
  const live = overlay?.liveByN?.get(Number(n));
  if (!live) return basePlan;
  const scenes = basePlan.scenes || [];
  const lines = basePlan.lines || [];
  const questions = basePlan.questions || [];
  return {
    ...basePlan,
    plan: live.plan,
    words: wordsIn([live.plan, ...scenes, ...lines, ...questions].filter(Boolean).join('\n')),
    rev: compositeOutlineRev(basePlan.rev, overlay.noteRev),
    source: {
      notePath: overlay.notePath,
      noteTitle: overlay.noteTitle,
      heading: live.heading,
      noteRev: overlay.noteRev,
    },
  };
}

export async function listPlans(archiveDir, msId) {
  assertManuscriptId(msId);
  await requireMeta(archiveDir, msId);
  const dir = plansDir(archiveDir, msId);
  const out = {};
  if (await ensureSafePlansDir(dir)) {
    await recoverPendingPlanRenames(dir);
    const entries = await listDirSafe(dir);
    const files = entries
      .filter((e) => !e.isSymbolicLink() && e.isFile() && planNumberOf(e.name) !== null)
      .map((e) => ({ name: e.name, n: planNumberOf(e.name) }))
      .sort((a, b) => a.n - b.n || comparePlanNames(a.name, b.name));

    for (const { name, n } of files) {
      const key = formatChapterKey(n);
      if (out[key]) continue;
      const fullPath = safeResolve(dir, name);
      if (!(await isRegularFileNoLink(fullPath))) continue;
      const buf = await fs.readFile(fullPath);
      const parsed = parsePlan(buf.toString('utf8'));
      out[key] = summarizePlan(n, parsed, name, hashBytes(buf));
    }
  }
  const overlay = await readOutlineOverlay(archiveDir, msId).catch(() => null);
  if (overlay?.liveByN) {
    for (const [n] of overlay.liveByN) {
      const key = formatChapterKey(n);
      const base = out[key] || summarizePlan(n, parsePlan(''), null, EMPTY_REV);
      out[key] = mergeOutlineIntoPlan(n, base, overlay);
    }
  }
  const outline = overlay
    ? {
        notePath: overlay.notePath,
        noteTitle: overlay.noteTitle,
        level: overlay.level,
        missing: Boolean(overlay.missing),
        closed: Boolean(overlay.closed),
        canStepBack: Boolean(overlay.canStepBack),
        drift: overlay.drift,
      }
    : null;
  return { plans: out, emptyRev: EMPTY_REV, outline };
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
  const expectedRev = optionalRev(body.expectedRev, 'expectedRev');

  return withManuscriptLock(archiveDir, msId, async () => {
    const meta = await requireMeta(archiveDir, msId);
    const dir = plansDir(archiveDir, msId);
    const cur = await readPlanUnlocked(dir, n);
    const overlay = await readOutlineOverlay(archiveDir, msId).catch(() => null);
    const live = overlay?.liveByN?.get(n) || null;

    if (live) {
      const curComposite = compositeOutlineRev(cur.rev, overlay.noteRev);
      if (expectedRev && expectedRev !== curComposite) {
        const err = httpError(409, 'This chapter plan changed elsewhere.');
        err.payload = {
          error: err.message,
          conflict: true,
          currentRev: curComposite,
          plan: mergeOutlineIntoPlan(n, summarizePlan(n, cur.parsed, cur.file, cur.rev), overlay),
        };
        throw err;
      }
      if (body.plan !== undefined && String(body.plan || '') !== String(live.plan || '')) {
        try {
          await writeLinkedOutlinePlan(archiveDir, msId, n, body.plan || '', { expectedNoteRev: overlay.noteRev });
        } catch (err) {
          if (err?.statusCode === 409) {
            const latestOverlay = await readOutlineOverlay(archiveDir, msId).catch(() => overlay);
            const mergedPlan = mergeOutlineIntoPlan(n, summarizePlan(n, cur.parsed, cur.file, cur.rev), latestOverlay);
            err.payload = {
              error: err.message || 'This chapter plan changed elsewhere.',
              conflict: true,
              currentRev: mergedPlan.rev,
              plan: mergedPlan,
            };
          }
          throw err;
        }
      }
      let localPlan = summarizePlan(n, cur.parsed, cur.file, cur.rev);
      const hasLocalPatch = body.status !== undefined || scenes !== undefined || lines !== undefined || questions !== undefined;
      if (hasLocalPatch) {
        const statusProvided = body.status !== undefined;
        const nextFrontLines = statusProvided
          ? cur.parsed.frontLines.filter((entry) => entry.kind !== 'custom-status')
          : cur.parsed.frontLines;
        const merged = {
          status: statusProvided ? (body.status || '') : cur.parsed.status,
          frontLines: nextFrontLines,
          plan: cur.parsed.plan, // never copy outline note prose into plans/<nn>.md
          scenes: scenes !== undefined ? scenes : cur.parsed.scenes,
          lines: lines !== undefined ? lines : cur.parsed.lines,
          questions: questions !== undefined ? questions : cur.parsed.questions,
          extraFront: cur.parsed.extraFront,
          extraSections: cur.parsed.extraSections,
        };
        localPlan = (await writePlanUnlocked(archiveDir, meta, dir, n, merged, cur)).plan;
      }
      const freshOverlay = await readOutlineOverlay(archiveDir, msId).catch(() => overlay);
      return { n, plan: mergeOutlineIntoPlan(n, localPlan, freshOverlay) };
    }

    if (expectedRev && cur.rev !== expectedRev) {
      throw planConflict(n, cur.buf, cur.rev, cur.file);
    }
    const statusProvided = body.status !== undefined;
    const nextFrontLines = statusProvided
      ? cur.parsed.frontLines.filter((entry) => entry.kind !== 'custom-status')
      : cur.parsed.frontLines;
    const merged = {
      status: statusProvided ? (body.status || '') : cur.parsed.status,
      frontLines: nextFrontLines,
      plan: body.plan !== undefined ? (body.plan || '') : cur.parsed.plan,
      scenes: scenes !== undefined ? scenes : cur.parsed.scenes,
      lines: lines !== undefined ? lines : cur.parsed.lines,
      questions: questions !== undefined ? questions : cur.parsed.questions,
      extraFront: cur.parsed.extraFront,
      extraSections: cur.parsed.extraSections,
    };
    const { plan } = await writePlanUnlocked(archiveDir, meta, dir, n, merged, cur);
    return { n, plan };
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
  const expectedFromRev = optionalRev(body.expectedFromRev, 'expectedFromRev');
  const expectedToRev = optionalRev(body.expectedToRev, 'expectedToRev');

  return withManuscriptLock(archiveDir, msId, async () => {
    const meta = await requireMeta(archiveDir, msId);
    const dir = plansDir(archiveDir, msId);
    const overlay = await readOutlineOverlay(archiveDir, msId).catch(() => null);
    const revFor = (n, cur) =>
      overlay?.liveByN?.has(n) ? compositeOutlineRev(cur.rev, overlay.noteRev) : cur.rev;
    const conflictFor = (n, cur, side) => {
      const err = planConflict(n, cur.buf, cur.rev, cur.file, { side });
      if (overlay?.liveByN?.has(n)) {
        const merged = mergeOutlineIntoPlan(n, summarizePlan(n, cur.parsed, cur.file, cur.rev), overlay);
        err.payload.currentRev = merged.rev;
        err.payload.plan = merged;
      }
      return err;
    };

    const fromCur = await readPlanUnlocked(dir, fromN);
    if (expectedFromRev && revFor(fromN, fromCur) !== expectedFromRev) {
      throw conflictFor(fromN, fromCur, 'from');
    }
    if (index >= fromCur.parsed.scenes.length) {
      throw httpError(400, 'That scene is not in this chapter.');
    }

    if (fromN === toN) {
      const nextScenes = [...fromCur.parsed.scenes];
      const [scene] = nextScenes.splice(index, 1);
      const insertAt = hasToIndex ? Math.min(rawToIndex, nextScenes.length) : nextScenes.length;
      nextScenes.splice(insertAt, 0, scene);
      const { plan } = await writePlanUnlocked(
        archiveDir, meta, dir, fromN,
        { ...fromCur.parsed, scenes: nextScenes },
        fromCur,
        { conflictExtra: { side: 'from' } }
      );
      return {
        moved: { scene, fromN, fromIndex: index, toN, toIndex: insertAt },
        plans: { [formatChapterKey(fromN)]: mergeOutlineIntoPlan(fromN, plan, overlay) },
      };
    }

    const toCur = await readPlanUnlocked(dir, toN);
    if (expectedToRev && revFor(toN, toCur) !== expectedToRev) {
      throw conflictFor(toN, toCur, 'to');
    }
    if (toCur.parsed.scenes.length >= MAX_ITEMS) {
      throw httpError(400, 'scenes has too many items.');
    }

    const fromScenes = [...fromCur.parsed.scenes];
    const [scene] = fromScenes.splice(index, 1);
    const toScenes = [...toCur.parsed.scenes];
    const insertAt = hasToIndex ? Math.min(rawToIndex, toScenes.length) : toScenes.length;
    toScenes.splice(insertAt, 0, scene);

    // Write destination first so a failed write never drops the scene from the source.
    const writtenTo = await writePlanUnlocked(
      archiveDir, meta, dir, toN,
      { ...toCur.parsed, scenes: toScenes },
      toCur,
      { conflictExtra: { side: 'to' } }
    );

    // Before removing the scene from the source (including trash path), synchronously confirm
    // both the destination and the source are unchanged with zero async gap before renameSync.
    const verifyDestinationStillHasMoveSync = () => {
      const toPath = safeResolve(dir, writtenTo.file);
      const nowBuf = bytesNow(toPath);
      const nowRev = nowBuf ? hashBytes(nowBuf) : EMPTY_REV;
      if (nowRev !== writtenTo.plan.rev) {
        throw planConflict(toN, nowBuf, nowRev, nowBuf ? writtenTo.file : null, { side: 'to' });
      }
    };

    let writtenFrom;
    try {
      writtenFrom = await writePlanUnlocked(
        archiveDir, meta, dir, fromN,
        { ...fromCur.parsed, scenes: fromScenes },
        fromCur,
        { conflictExtra: { side: 'from' }, lastLookExtra: verifyDestinationStillHasMoveSync }
      );
    } catch (err) {
      // Roll back the destination only if the source was definitely not modified by our write:
      // either our synchronous lastLook aborted before rename (409 conflict), or the original
      // source bytes are still intact on disk. If the source rename committed and a later step
      // (such as syncDir) failed, retain the destination copy so the moved scene is never lost.
      try {
        const abortedBeforeRename = err?.statusCode === 409 && err?.payload?.conflict === true;
        const fromNowBuf = fromCur.file ? bytesNow(safeResolve(dir, fromCur.file)) : null;
        const sourceIntact = Boolean(fromNowBuf && hashBytes(fromNowBuf) === fromCur.rev);
        if (abortedBeforeRename || sourceIntact) {
          await rollbackPlanWrite(dir, toCur, writtenTo.file, writtenTo.plan.rev);
        }
      } catch {
        // Leave destination intact rather than risking losing the scene.
      }
      throw err;
    }

    return {
      moved: { scene, fromN, fromIndex: index, toN, toIndex: insertAt },
      plans: {
        [formatChapterKey(fromN)]: mergeOutlineIntoPlan(fromN, writtenFrom.plan, overlay),
        [formatChapterKey(toN)]: mergeOutlineIntoPlan(toN, writtenTo.plan, overlay),
      },
    };
  });
}
