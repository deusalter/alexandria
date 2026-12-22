/* The year of a book as you write it: "1867", "c. 370 BC", "-370", "19th century". */

/** { year, yearLabel }: a number to sort by, or null when there is none, and your own words for it. */
export function yearOf(text) {
  const said = String(text || '').trim().replace(/\s+/g, ' ');
  const before = /^[-−–] ?\d/.test(said) || /\bB\.? ?C\.?(?: ?E\.?)?(?![a-z])/i.test(said), century = /\b(\d{1,2})(?:st|nd|rd|th)[ -]c(?:\.|ent)/i.exec(said), digits = /\d{1,4}/.exec(said);
  let year = null;
  if (century) year = before ? -century[1] * 100 : (century[1] - 1) * 100 + 1; // the first year of it
  else if (digits) year = Number(digits[0]) * (before ? -1 : 1);
  return { year, yearLabel: said };
}
