// Bringing a file back must never take away what can still be read. A file of one record to a line (marks, say) keeps
// every whole line as it is; only a broken line gives way, to the same record as it was in the earlier copy.
const readable = (line) => {
  try { JSON.parse(line.replace(/^\uFEFF/, '')); return true; } catch { return false; }
};
const idOf = (line) => /"id"\s*:\s*"([^"\\]+)"/.exec(line)?.[1];
const targetOf = (line) => /"target"\s*:\s*"([^"\\]+)"/.exec(line)?.[1];
const norm = (line) => line.replace(/^\uFEFF/, '').replace(/\r$/, '');

/** Whether index `prefix.length` is a syntactically valid position for a nested JSON object value. */
function isNestedValuePos(prefix) {
  const stack = [];
  let inStr = false;
  let esc = false;
  let last = '';
  for (let j = 0; j < prefix.length; j++) {
    const ch = prefix[j];
    if (inStr) {
      if (esc) esc = false;
      else if (ch === '\\') esc = true;
      else if (ch === '"') { inStr = false; last = '"'; }
      continue;
    }
    if (ch === ' ' || ch === '\t' || ch === '\r' || ch === '\n') continue;
    if (ch === '"') { inStr = true; continue; }
    if (ch === '{' || ch === '[') stack.push(ch);
    else if (ch === '}' || ch === ']') {
      if (!stack.length) return false;
      stack.pop();
    }
    last = ch;
  }
  if (inStr || stack.length === 0) return false;
  const top = stack[stack.length - 1];
  return last === ':' || last === '[' || (last === ',' && top === '[');
}

/** A record written onto the end of a torn line, with no line break between them, is still a whole record. */
function split(line) {
  for (let i = line.indexOf('{', 1); i > 0; i = line.indexOf('{', i + 1)) {
    const tail = line.slice(i);
    if (tail.startsWith('{"id"') && readable(tail) && !isNestedValuePos(line.slice(0, i))) return [line.slice(0, i), tail];
  }
  return [line, null];
}

/**
 * `current` with its broken lines made good from `earlier`, as far as that can be done: { text, whole, mended, left }.
 * `whole` is how many records could be read before, `left` how many broken lines stay as they were.
 */
export function mend(current, earlier) {
  const lines = current.toString('utf8').split('\n');
  const old = earlier.toString('utf8').split('\n').map(norm).filter((l) => l.trim() && readable(l));
  const have = new Set(lines.filter((l) => l.trim() && readable(l)).map(idOf).filter(Boolean));
  const haveLines = new Set(lines.filter((l) => l.trim() && readable(l)).map(norm));
  const isHave = (l) => haveLines.has(norm(l)) || Boolean(idOf(l) && have.has(idOf(l)));
  const remember = (l) => {
    haveLines.add(norm(l));
    const id = idOf(l);
    if (id) have.add(id);
  };
  const out = [];
  let whole = 0;
  let mended = 0;
  let left = 0;
  for (const line of lines) {
    if (!line.trim()) { out.push(line); continue; }
    if (readable(line)) { whole++; out.push(line); continue; }
    const bare = norm(line).replace(/\u0000+/g, '').trim();
    if (!bare) { mended++; continue; } // a run of nothing
    if (readable(bare)) {
      if (!isHave(bare)) { out.push(bare); remember(bare); whole++; }
      mended++;
      continue;
    }
    const [torn, tail] = split(bare);
    const tailId = tail ? idOf(tail) : null;
    const tailNorm = tail ? norm(tail) : null;
    const available = (l) => !isHave(l) && norm(l) !== tailNorm && (!tailId || idOf(l) !== tailId);
    if (tail && readable(torn)) {
      if (available(torn)) { out.push(torn); remember(torn); whole++; }
      mended++;
    } else {
      const id = idOf(torn);
      const tornTarget = targetOf(torn);
      const sameTarget = (l) => !tornTarget || !targetOf(l) || targetOf(l) === tornTarget;
      const was =
        (id && old.find((l) => idOf(l) === id && sameTarget(l) && available(l))) ||
        (!id && torn.length >= 20 && old.find((l) => l.startsWith(torn) && available(l)));
      if (was) { out.push(was); remember(was); mended++; }
      else { out.push(tail ? torn : line); left++; } // left exactly as it was
    }
    if (tail) {
      if (!isHave(tail)) { out.push(tail); remember(tail); whole++; }
      mended++;
    }
  }
  let text = out.join('\n');
  if (text && !text.endsWith('\n')) text += '\n';
  return { text: Buffer.from(text), whole, mended, left };
}

/** Whether there is anything in a page of words besides nothing. */
export const hasWords = (buf) => buf.toString('utf8').replace(/[\u0000\s\uFEFF\uFFFD]+/g, '').length > 0;
