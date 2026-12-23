// One spelling of a word for finding it, shared by the builder and the reader of the dictionary.
export const fold = (word) => String(word || '')
  .replace(/\u00ad/g, '')
  .replace(/[\u1fbd\u1fbf]/g, "'") // a Greek elision typed as a koronis, which NFKD would take for a mark
  .normalize('NFKD').replace(/\p{M}/gu, '')
  .toLowerCase()
  .replace(/æ/g, 'ae').replace(/œ/g, 'oe')
  .replace(/[\u2018\u2019\u02bc]/g, "'")
  .replace(/[\u2010\u2011]/g, '-')
  .replace(/\s+/g, ' ')
  .trim();
