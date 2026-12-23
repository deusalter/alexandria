/**
 * A licence notice set as prose for Settings → About. The text files are wrapped at seventy-odd
 * columns and often keep the comment marks of the source they were copied from; here those lines
 * run on again and the marks are left out. Only the look changes: the plain file beside the program
 * keeps every notice as it came.
 */
const RULE = /^[-=*_~#]{3,}$/;
// A line that starts something of its own: a list item, or a copyright line with its year or sign.
const OPENS = /^([*•–-]\s|\d{1,2}[.)]\s|\([a-z0-9]{1,3}\)\s|[a-z]\)\s|copyright\s*(\(c\)|©|\d{4})|\(c\)\s*\d{4}|©)/i;

export function paragraphs(text) {
  let plain = text.replace(/\r\n?/g, '\n');
  if (/^\s*\/\*/.test(plain)) plain = plain.replace(/^[ \t]*(\/\*+!?|\*+\/|\*(?=[ \t]|$))/gm, '').replace(/\*+\/[ \t]*$/gm, '');
  plain = plain.replace(/^[ \t]*(\/\/|%%)/gm, '');
  return plain.split(/\n[ \t]*\n/).map(block => {
    const lines = block.split('\n').map(row => row.trimEnd()).filter(row => row.trim() && !RULE.test(row.trim()));
    const rows = lines.map(row => row.trim());
    // The column this block was wrapped at, as far as its longest line tells.
    // Indentation counts: it took up room on the line.
    const width = Math.min(72, Math.max(0, ...lines.map(row => row.length)));
    return rows.reduce((out, row, i) => {
      if (!i) return row;
      // It was wrapped if the next word would not have fitted, give or take a ragged edge.
      const wrapped = lines[i - 1].length >= 40 && lines[i - 1].length + 1 + row.split(' ')[0].length > width - 10;
      return out + (wrapped && !OPENS.test(row) ? ' ' : '\n') + row;
    }, '');
  }).filter(Boolean);
}
