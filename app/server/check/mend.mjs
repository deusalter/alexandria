// Bringing a file back must never take away what can still be read. A file of one record to a line (marks, say) keeps
// every whole line as it is; only a broken line gives way, to the same record as it was in the earlier copy.
const readable = (line) => {
  try { const v = JSON.parse(line.replace(/^\uFEFF/, '')); return Boolean(v) && typeof v === 'object' && !Array.isArray(v); } catch { return false; }
};
const idOf = (line) => /"id"\s*:\s*"([^"\\]+)"/.exec(line)?.[1];
const norm = (line) => line.replace(/^\uFEFF/, '').replace(/\r$/, '');

/** Whether a record may stand inside the one that `before` begins: after a colon, or in a list. */
function mayBeInside(before) {
  const open = [];
  let last = '';
  for (const [sign] of before.matchAll(/"(?:[^"\\]|\\.)*(?:"|$)|\S/g)) {
    if (sign[0] === '"' && (sign.length < 2 || !sign.endsWith('"'))) return false; // in the middle of its words
    if (sign === '{' || sign === '[') open.push(sign);
    else if ((sign === '}' || sign === ']') && !open.pop()) return false;
    last = sign;
  }
  return open.length > 0 && (last === ':' || last === '[' || (last === ',' && open.at(-1) === '['));
}

/**
 * A record written onto the end of a torn line, with no line break between them, is still a whole record: [torn, tail].
 * Where it may be a part of the torn one, as a reply is, nobody can tell them apart: `inside` has it.
 */
function split(line) {
  for (let i = line.indexOf('{"id"', 1); i > 0; i = line.indexOf('{"id"', i + 1)) {
    const tail = line.slice(i);
    if (readable(tail)) return mayBeInside(line.slice(0, i)) ? { torn: line, inside: tail } : { torn: line.slice(0, i), tail };
  }
  return { torn: line };
}

/**
 * `current` with its broken lines made good from `earlier`, as far as that can be done: { text, whole, mended, left }.
 * `whole` is how many records could be read before, `left` how many broken lines stay as they were. The records with
 * these `ids`, which are missing without having been removed, are written after the rest.
 */
export function mend(current, earlier, ids = []) {
  const lines = current.toString('utf8').split('\n');
  const old = earlier.toString('utf8').split('\n').map(norm).filter((l) => l.trim() && readable(l));
  const have = new Set(lines.filter((l) => l.trim() && readable(l)).map(idOf).filter(Boolean));
  const lineHere = new Set(lines.map(norm));
  const isHere = (l) => lineHere.has(l) || have.has(idOf(l));
  const out = [];
  let whole = 0;
  let mended = 0;
  let left = 0;
  for (const line of lines) {
    if (!line.trim()) { out.push(line); continue; }
    if (readable(line)) { whole++; out.push(line); continue; }
    const bare = norm(line).replace(/\u0000+/g, '').trim();
    if (!bare) { mended++; continue; } // a run of nothing
    const keep = (l) => { out.push(l); lineHere.add(l); if (idOf(l)) have.add(idOf(l)); whole++; mended++; };
    if (readable(bare)) { keep(bare); continue; }
    const { torn, tail, inside } = split(bare);
    if (readable(torn)) keep(torn); // two whole ones
    else {
      const id = idOf(torn);
      const free = old.filter((l) => !isHere(l) && !(tail && (l === tail || idOf(l) === idOf(tail))));
      const was = (torn.length >= 20 && free.find((l) => l.startsWith(torn))) || (id && free.find((l) => idOf(l) === id));
      // What can be read in it goes only when the earlier copy has it too.
      if (was && (!inside || was.includes(inside))) { out.push(was); lineHere.add(was); if (idOf(was)) have.add(idOf(was)); mended++; }
      else { out.push(tail ? torn : line); left++; } // left exactly as it was
    }
    if (tail) keep(tail);
  }
  while (ids.length && out.length && !out.at(-1).trim()) out.pop();
  for (const line of old) if (ids.includes(idOf(line)) && !have.has(idOf(line))) { out.push(line); have.add(idOf(line)); mended++; }
  let text = out.join('\n');
  if (text && !text.endsWith('\n')) text += '\n';
  return { text: Buffer.from(text), whole, mended, left };
}

/** Whether there is anything in a page of words besides nothing. */
export const hasWords = (buf) => buf.toString('utf8').replace(/[\u0000\s\uFEFF\uFFFD]+/g, '').length > 0;
