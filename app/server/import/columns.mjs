/** A table that was typed: its parts stand side by side, each under its own number, as the four parts of Kant's tables do. Read line
    by line it is nonsense ("Of Quantity Of Quality"). Here its parts follow each other, in the order of their numbers. Only the
    spaces between the words change. */

const PAIR = /^(\s*)(\d{1,2})(\s{3,})(\d{1,2})\s*$/, LONE = /^\s*\d{1,2}\s*$/;

/** The letters of a node, line by line, each with the elements it stands in. */
function lettersOf(node) {
  const lines = [[]];
  const walk = (n, within) => {
    if (n.type === 'text') { for (const c of n.data.replace(/\r\n?/g, '\n').replace(/\t/g, '        ')) if (c === '\n') lines.push([]); else lines.at(-1).push([c === '\u00A0' ? ' ' : c, within]); return; }
    if (n.name === 'br') { lines.push([]); return; }
    for (const child of n.children || []) walk(child, n === node ? within : [...within, n]);
  };
  walk(node, []); return lines;
}
const read = (line) => line.map(([c]) => c).join('');
const trim = (line) => { let a = 0, b = line.length; while (a < b && line[a][0] === ' ') a++; while (b > a && line[b - 1][0] === ' ') b--; return line.slice(a, b); };

/** The widest room that all lines leave between two columns, as [from, to]; null when there is none. */
function roomBetween(texts, from, to) {
  let best = null, start = -1;
  for (let x = from; x <= to; x++) {
    const free = x < to && texts.every((t) => (t[x] ?? ' ') === ' ');
    if (free && start < 0) start = x;
    if (!free && start >= 0) { if (!best || x - start > best[1] - best[0]) best = [start, x]; start = -1; }
  }
  return best && best[1] - best[0] > 1 ? best : null;
}

/** The same node with its parts one after another; the node itself when it is not such a table. */
export function partsInOrder(node) {
  const lines = lettersOf(node), texts = lines.map(read), out = []; let parted = 0;
  const part = (some) => { if (out.length && out.at(-1).length) out.push([]); let number = false; for (const line of some) { if (!line.length && (number || !out.at(-1)?.length)) continue; out.push(line); number = LONE.test(read(line)); } };
  for (let i = 0; i < lines.length; i++) {
    const pair = PAIR.exec(texts[i]);
    if (!pair || +pair[4] !== +pair[2] + 1) { if (LONE.test(texts[i])) { let j = i + 1; while (j < lines.length && !LONE.test(texts[j]) && !PAIR.test(texts[j])) j++; part(lines.slice(i, j).map(trim)); i = j - 1; } else out.push(trim(lines[i])); continue; }
    let j = i + 1; while (j < lines.length && !LONE.test(texts[j]) && !PAIR.test(texts[j])) j++;
    const left = pair[1].length + pair[2].length, room = roomBetween(texts.slice(i, j), left, left + pair[3].length); if (!room) return node;
    const both = lines.slice(i, j); part(both.map((l) => trim(l.slice(0, room[0])))); part(both.map((l) => trim(l.slice(room[1])))); parted++; i = j - 1;
  }
  if (!parted) return node;
  // What was one element over two parts is one in each; a name that is led to stays with the first.
  const top = { ...node, children: [] }, named = new Set();
  const open = (el, parent) => { const copy = { ...el, attribs: { ...el.attribs }, children: [], parent }; if (named.has(el)) delete copy.attribs.id; named.add(el); parent.children.push(copy); return copy; };
  const say = (text, parent) => { const last = parent.children.at(-1); if (last?.type === 'text') last.data += text; else parent.children.push({ type: 'text', data: text, parent }); };
  out.forEach((line, n) => {
    if (n) say('\n', top); let was = [], at = [top];
    for (const [c, within] of line) { let k = 0; while (k < was.length && k < within.length && was[k] === within[k]) k++; at.length = k + 1; for (; k < within.length; k++) at.push(open(within[k], at[k])); was = within; say(c, at.at(-1)); }
  });
  return top;
}
