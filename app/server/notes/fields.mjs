/* What a note says of itself in its own text, the way Dataview writes it: `Seen:: 2026-03-14` on a line, `[height:: 3]` or
   `(height:: 3)` among the words. It is only read. */
const KEY = String.raw`[\p{L}\p{N}\p{Extended_Pictographic}][-\p{L}\p{N}\p{Extended_Pictographic}\uFE0F_ /]{0,80}?`,
  LINE = new RegExp(String.raw`^[\s>]*(?:[-*+]\s+|\d+[.)]\s+)?[*_~]*(${KEY})[*_~]*::(?:\s+(.*))?$`, 'u'),
  AMONG = new RegExp(String.raw`[[(]\s*[*_~]*(${KEY})[*_~]*::((?:\[\[[^\]]*\]\]|[^[\]()])*)[\])]`, 'gu'),
  TASK = /^[\s>]*(?:[-*+]|\d+[.)])\s+\[[^\]]?\]\s/, // what is said of a task is the task's own
  FENCE = /^[\s>]*(`{3,}|~{3,})/;

/** { name: [what was said, …] } of a note's text, or null. */
export function fieldsIn(text) {
  if (!text.includes('::')) return null;
  const found = {};
  let fence = null,
    front = /^\uFEFF?---[ \t]*\r?\n/.test(text);
  const add = (name, said) => {
    if (!said?.trim()) return;
    if (!Object.hasOwn(found, name)) Object.defineProperty(found, name, { value: [], enumerable: true });
    found[name].push(said.trim());
  };
  for (const [i, raw] of text.split(/\r?\n/).entries()) {
    if (front) {
      if (i && /^(?:---|\.\.\.)[ \t]*$/.test(raw)) front = false;
      continue;
    }
    const f = FENCE.exec(raw)?.[1];
    if (f && (!fence || (f[0] === fence[0] && f.length >= fence.length))) {
      fence = fence ? null : f;
      continue;
    }
    if (fence || !raw.includes('::') || TASK.test(raw)) continue;
    const line = raw.replace(/(`+)[^`]+?\1/g, ' '),
      among = [...line.matchAll(AMONG)];
    if (among.length) for (const [, name, said] of among) add(name.trim(), said);
    else {
      const m = LINE.exec(line);
      if (m) add(m[1].trim(), m[2]);
    }
  }
  return Object.keys(found).length ? found : null;
}
