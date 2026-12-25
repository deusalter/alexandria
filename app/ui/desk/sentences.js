// The sentences of a text, for the page and for the server.
const segmenter = new Intl.Segmenter('en', { granularity: 'sentence' });
const SHORT = /(^|[\s(“"])(Mr|Mrs|Ms|Dr|St|Prof|Capt|Col|Gen|Rev|Mme|Mlle|M|No|vs|cf|p|pp|vol|ch|[A-Z])\.\s*$/;
/** The sentences of a text as [from, to], whole and in order. */
export function sentences(text) {
  const out = [];
  for (const { index, segment } of segmenter.segment(text)) {
    const last = out.at(-1);
    if (last && SHORT.test(text.slice(...last))) last[1] = index + segment.length;
    else out.push([index, index + segment.length]);
  }
  return out;
}
