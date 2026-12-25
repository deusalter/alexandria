// Bringing a file back must never take away what can still be read. A file of one record to a line (marks, say) keeps
// every whole line as it is; only a broken line gives way, to the same record as it was in the earlier copy.
const readable = (line) => {
  try { const v = JSON.parse(line.replace(/^\uFEFF/, '')); return Boolean(v) && typeof v === 'object' && !Array.isArray(v); } catch { return false; }
};
const idOf = (line) => /"id"\s*:\s*"([^"\\]+)"/.exec(line)?.[1];

/** A record written onto the end of a torn line, with no line break between them, is still a whole record. */
function split(line) {
  for (let i = line.indexOf('{', 1); i > 0; i = line.indexOf('{', i + 1)) {
    const tail = line.slice(i);
    if (tail.startsWith('{"id"') && readable(tail)) return [line.slice(0, i), tail];
  }
  return [line, null];
}

/**
 * `current` with its broken lines made good from `earlier`, as far as that can be done: { text, whole, mended, left }.
 * `whole` is how many records could be read before, `left` how many broken lines stay as they were. The records with
 * these `ids`, which are missing without having been removed, are written after the rest.
 */
export function mend(current, earlier, ids = []) {
  const lines = current.toString('utf8').split('\n');
  const old = earlier.toString('utf8').split('\n').map((l) => l.replace(/\r$/, '')).filter((l) => l.trim() && readable(l));
  const have = new Set(lines.filter((l) => l.trim() && readable(l)).map(idOf).filter(Boolean));
  const out = [];
  let whole = 0;
  let mended = 0;
  let left = 0;
  for (const line of lines) {
    if (!line.trim()) { out.push(line); continue; }
    if (readable(line)) { whole++; out.push(line); continue; }
    const bare = line.replace(/\u0000+/g, '').trim();
    if (!bare) { mended++; continue; } // a run of nothing
    if (readable(bare)) { out.push(bare); have.add(idOf(bare)); whole++; mended++; continue; }
    const [torn, tail] = split(bare);
    const id = idOf(torn);
    const was = (id && old.find((l) => idOf(l) === id)) || (torn.length >= 20 && old.find((l) => l.startsWith(torn)));
    if (was && !have.has(idOf(was))) { out.push(was); have.add(idOf(was)); mended++; }
    else { out.push(tail ? torn : line); left++; } // left exactly as it was
    if (tail) { out.push(tail); have.add(idOf(tail)); whole++; mended++; }
  }
  while (ids.length && out.length && !out.at(-1).trim()) out.pop();
  for (const line of old) if (ids.includes(idOf(line)) && !have.has(idOf(line))) { out.push(line); have.add(idOf(line)); mended++; }
  let text = out.join('\n');
  if (text && !text.endsWith('\n')) text += '\n';
  return { text: Buffer.from(text), whole, mended, left };
}

/** Whether there is anything in a page of words besides nothing. */
export const hasWords = (buf) => buf.toString('utf8').replace(/[\u0000\s\uFEFF\uFFFD]+/g, '').length > 0;
