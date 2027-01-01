/* Atomic ticking of task boxes shown inside query blocks (dataview TASK / tasks).
   Uses the same file write path as ticking in the note itself: atomic PUT with expected
   revision/mtime, line lookup by words if the note shifted meanwhile, and one Step back. */
import { api, putWords } from '../archive.js';
import { emit } from '../bus.js';
import { toast } from '../pieces.js';
import { ask, nowOpen, wroteIn } from './folders.js';

const TASK_LINE = /^([ \t]*(?:>[ \t]*)*(?:[-*+]|\d+[.)])[ \t]+\[)([^\]]?)(\][ \t]+)(.*)$/;
const FENCE = /^[ \t]*(`{3,}|~{3,})/;

const normWords = s => String(s || '').replace(/\s+\^[\w-]+$/, '').trim().replace(/\s+/g, ' ');

/** Parses task lines in `content` outside frontmatter and fenced code blocks, with exact char offsets. */
export function scanTaskLines(content) {
  const src = String(content || '');
  const tasks = [];
  let i = src[0] === '\uFEFF' ? 1 : 0;
  let lineNum = 0;
  let inFront = false;
  let fence = null;
  while (i <= src.length) {
    let nl = src.indexOf('\n', i);
    if (nl < 0) nl = src.length;
    const rawEnd = nl > i && src[nl - 1] === '\r' ? nl - 1 : nl;
    const line = src.slice(i, rawEnd);
    lineNum++;
    if (lineNum === 1 && line === '---') {
      inFront = true;
    } else if (inFront) {
      if (/^(?:---|\.\.\.)[ \t]*$/.test(line)) inFront = false;
    } else {
      const fm = FENCE.exec(line);
      if (fm) {
        if (!fence) fence = fm[1];
        else if (line.trim().startsWith(fence) && !line.trim().slice(fence.length).replaceAll(fence[0], '').trim()) fence = null;
      } else if (!fence) {
        const m = TASK_LINE.exec(line);
        if (m) {
          const status = m[2] || '';
          const markStart = i + m[1].length;
          const markEnd = markStart + status.length;
          tasks.push({
            line: lineNum,
            status: status || ' ',
            done: status.toLowerCase() === 'x',
            text: m[4].trim(),
            norm: normWords(m[4]),
            markStart,
            markEnd,
          });
        }
      }
    }
    if (nl >= src.length) break;
    i = nl + 1;
  }
  return tasks;
}

/** Finds a task line by line number first, then by its words if the file changed meanwhile,
    and flips only its single checkbox character, touching nothing else in `content`. */
export function toggleTaskInText(content, { line = 0, text = '', expectedDone = null, targetMark = null } = {}) {
  const want = normWords(text);
  if (!want) return { missing: true };
  const all = scanTaskLines(content);
  const byWords = all.filter(c => c.norm === want);
  if (!byWords.length) return { missing: true };

  let picked = null;
  if (line > 0) {
    picked = byWords.find(c => c.line === line && (expectedDone == null || c.done === expectedDone)) || null;
  }
  if (!picked) {
    const pool = expectedDone == null ? byWords : byWords.filter(c => c.done === expectedDone);
    if (!pool.length) {
      const closest = [...byWords].sort((a, b) => Math.abs(a.line - (line || 1)) - Math.abs(b.line - (line || 1)))[0];
      return { already: true, line: closest.line, status: closest.status };
    }
    picked = [...pool].sort((a, b) => Math.abs(a.line - (line || 1)) - Math.abs(b.line - (line || 1)))[0];
  }

  const prevMark = picked.status || ' ';
  const nextMark = targetMark != null ? targetMark : (picked.done ? ' ' : 'x');
  if (picked.status === nextMark && picked.markEnd - picked.markStart === nextMark.length) {
    return { already: true, line: picked.line, status: picked.status };
  }
  const nextContent = content.slice(0, picked.markStart) + nextMark + content.slice(picked.markEnd);
  return { found: true, nextContent, prevMark, nextMark, line: picked.line };
}

async function toggleNoteTask(path, spec) {
  let targetPath = path;
  const open = nowOpen();
  if (open?.path === targetPath && typeof open.save === 'function') {
    await open.save().catch(() => {});
  }
  for (let attempt = 0; attempt < 4; attempt++) {
    let note;
    try {
      ({ note } = await ask('/api/notes/file', { path: targetPath }));
    } catch (e) {
      if (e.data?.now && e.data.now !== targetPath) {
        targetPath = e.data.now;
        continue;
      }
      if (e.status === 404) return { missingNote: true };
      throw e;
    }
    if (!note || typeof note.content !== 'string') return { missingNote: true };
    const res = toggleTaskInText(note.content, spec);
    if (res.missing) return { missing: true, path: note.path };
    if (res.already) return { already: true, path: note.path, line: res.line };
    try {
      await api('PUT', '/api/notes/file', {
        path: note.path,
        content: res.nextContent,
        expectedMtimeMs: note.mtimeMs,
        ...(note.rev ? { expectedRev: note.rev } : {}),
      });
      wroteIn({ path: note.path }, note.content, res.nextContent);
      const cur = nowOpen();
      if (cur?.path === note.path) await cur.follow?.().catch(() => {});
      emit('notes:changed', { words: true });
      return { ok: true, path: note.path, line: res.line, prevMark: res.prevMark, nextMark: res.nextMark };
    } catch (e) {
      if (e.data?.now && e.data.now !== targetPath) {
        targetPath = e.data.now;
        continue;
      }
      if (e.status === 409) continue;
      if (e.status === 404) return { missingNote: true };
      throw e;
    }
  }
  throw new Error('Could not save that tick. Try again.');
}

async function toggleDayTask(dayId, spec) {
  const url = '/api/memory/' + encodeURIComponent(dayId);
  for (let attempt = 0; attempt < 3; attempt++) {
    let got;
    try {
      got = await api('GET', url);
    } catch (e) {
      if (e.status === 404) return { missingNote: true };
      throw e;
    }
    const body = typeof got?.body === 'string' ? got.body : '';
    const res = toggleTaskInText(body, spec);
    if (res.missing) return { missing: true };
    if (res.already) return { already: true, line: res.line };
    try {
      await api('PUT', url, { body: res.nextContent, was: body });
      putWords(dayId, res.nextContent.split(/\r?\n\s*\r?\n/).filter(p => p.trim()));
      emit('notes:changed', { words: true });
      return { ok: true, dayId, line: res.line, prevMark: res.prevMark, nextMark: res.nextMark };
    } catch (e) {
      if (e.status === 409) continue;
      if (e.status === 404) return { missingNote: true };
      throw e;
    }
  }
  throw new Error('Could not save that tick. Try again.');
}

/** Ticks or unticks a task shown in a query block, with atomic write, word-based lookup,
    missing-line handling, and one Step back. */
export async function tickQueryTask(task, { onRedraw } = {}) {
  const wasDone = Boolean(task.done);
  const nextDone = !wasDone;
  const targetMark = nextDone ? 'x' : ' ';
  const isDay = Boolean(task.row?.id);
  const spec = { line: task.line, text: task.text, expectedDone: wasDone, targetMark };

  let res;
  try {
    res = isDay ? await toggleDayTask(task.row.id, spec) : await toggleNoteTask(task.row.path, spec);
  } catch (e) {
    toast(e.message || 'Could not tick that line.');
    onRedraw?.();
    return { error: true };
  }

  if (res.missing) {
    toast('That line is not in the note any more.');
    onRedraw?.();
    return res;
  }
  if (res.missingNote) {
    toast('That note is not there any more.');
    onRedraw?.();
    return res;
  }
  if (res.already) {
    onRedraw?.();
    return res;
  }

  let undone = false;
  toast(nextDone ? 'Ticked.' : 'Unticked.', 10000, {
    label: 'Step back',
    run: async () => {
      if (undone) return;
      undone = true;
      const backSpec = { line: res.line, text: task.text, expectedDone: nextDone, targetMark: res.prevMark };
      try {
        const back = isDay ? await toggleDayTask(res.dayId, backSpec) : await toggleNoteTask(res.path, backSpec);
        if (back.missing) {
          toast('That line is not in the note any more.');
          onRedraw?.();
        } else if (back.missingNote) {
          toast('That note is not there any more.');
          onRedraw?.();
        } else if (back.ok) {
          toast('Put back.');
        } else {
          onRedraw?.();
        }
      } catch (e) {
        undone = false;
        toast(e.message || 'Could not step back.');
      }
    },
  });
  return res;
}
