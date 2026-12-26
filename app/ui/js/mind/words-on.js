/* What the others said of a claim, one word of each: `said` is the first of them, and where three were asked `also` holds
   the rest. For the server and the page. */
export const wordsOn = claim => [claim?.said, ...(claim?.also || [])].filter(Boolean);
/** Puts a word on a claim in the place of what the same agent said of it before. agents: in the order they were asked. */
export function putWord(claim, word, agents) {
  const all = [...wordsOn(claim).filter(w => w.by !== word.by), word].sort((a, b) => agents.indexOf(a.by) - agents.indexOf(b.by));
  claim.said = all[0];
  if (all.length > 1) claim.also = all.slice(1);
  else delete claim.also;
}
