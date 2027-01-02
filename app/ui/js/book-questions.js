/* One canonical, reading-order list of a book's questions and explanations.
   Shared by the Reader's Contents panel, the Reader's left column, and the book's own page. */

/** Clean plain-text first words of an answer or quote, without markdown markers. */
export function firstWords(text, maxWords = 20, maxChars = 140) {
  const plain = String(text || '')
    .replace(/```[\s\S]*?```/g, ' ')
    .replace(/`([^`]+)`/g, '$1')
    .replace(/\*\*([^*]+)\*\*/g, '$1')
    .replace(/\*([^*]+)\*/g, '$1')
    .replace(/__([^_]+)__/g, '$1')
    .replace(/_([^_]+)_/g, '$1')
    .replace(/^#{1,6}\s+/gm, '')
    .replace(/\[([^\]]+)\]\([^)]+\)/g, '$1')
    .replace(/\s+/g, ' ')
    .trim();
  if (!plain) return '';
  const words = plain.split(' ');
  let out = words.slice(0, maxWords).join(' ');
  let cut = words.length > maxWords;
  if (out.length > maxChars) {
    out = out.slice(0, maxChars).replace(/\s+\S*$/, '').trim();
    cut = true;
  }
  return cut ? out.replace(/[,;:\s]+$/, '') + '…' : out;
}

const blockNumber = (block) => {
  if (!block || !block.includes(':')) return -1;
  const m = /:(\d+)$/.exec(block);
  return m ? Number(m[1]) : Number.MAX_SAFE_INTEGER;
};

/** Build the book's ordered list of questions and explanations from A.summons. */
export function bookQuestions(A, work, { chapters = null } = {}) {
  if (!A || !work?.id) return [];
  const rawChapters = Array.isArray(chapters)
    ? chapters
    : (Array.isArray(work.anchorTexts) && work.anchorTexts.length
      ? work.anchorTexts
      : (A.texts || []).filter((t) => t.workId === work.id).map((t) => t.id));
  const chapterIds = rawChapters.map((c) => (typeof c === 'string' ? c : c?.id)).filter(Boolean);
  const chapterOrder = new Map(chapterIds.map((id, i) => [id, i]));
  const firstChapter = chapterIds[0] || '';

  const out = [];
  for (const s of A.summons || []) {
    if (!s || !s.id) continue;
    const a = s.anchor || {};
    const rawBlock = typeof a.block === 'string' && a.block ? a.block
      : (typeof a.ref === 'string' && /^t-.+:/.test(a.ref) ? a.ref : '');
    const rawTextId = (typeof a.textId === 'string' && a.textId)
      || (rawBlock ? rawBlock.split(':')[0] : '')
      || (typeof a.ref === 'string' && chapterOrder.has(a.ref) ? a.ref : '');

    const inBook = (rawTextId && chapterOrder.has(rawTextId))
      || a.workId === work.id
      || a.ref === work.id
      || (rawTextId && A.get?.(rawTextId)?.workId === work.id);
    if (!inBook) continue;

    const textId = (rawTextId && chapterOrder.has(rawTextId)) ? rawTextId : (rawTextId || firstChapter);
    const block = rawBlock || '';
    const quote = String(a.quote || '').replace(/\u00ad/g, '').replace(/\s+/g, ' ').trim();
    const rawPrompt = String(s.prompt || '').replace(/\s+/g, ' ').trim();
    const rawResponse = Array.isArray(s.response)
      ? s.response.join('\n\n')
      : String(s.response || '');
    const followups = Array.isArray(s.followups) ? s.followups : [];
    const fallbackReply = s.parting?.text
      || followups.find((f) => f && f.who !== 'you' && f.text)?.text
      || '';
    const fullResponse = rawResponse.trim() || String(fallbackReply || '').trim();
    if (!rawPrompt && !fullResponse) continue;

    const isExplain = s.kind === 'explain';
    const genericExplain = isExplain && /^explain this (passage|page)\.?$/i.test(rawPrompt);
    const question = genericExplain && quote
      ? `Explain “${firstWords(quote, 10, 68)}”`
      : (rawPrompt || (quote ? firstWords(quote, 12, 80) : 'Question'));
    const answer = firstWords(fullResponse, 22, 150);
    const start = Number.isInteger(a.start) && a.start >= 0 ? a.start : 0;
    const agent = s.two ? (s.parting?.by || s.two[0] || s.agent || 'claude') : (s.agent || 'claude');

    out.push({
      id: s.id,
      kind: isExplain ? 'explain' : 'ask',
      isQuestion: true,
      agent,
      agents: s.two ? s.two.slice() : [agent].filter(Boolean),
      two: Boolean(s.two),
      workId: work.id,
      textId,
      block,
      target: block || textId,
      start,
      quote,
      question,
      answer,
      fullResponse,
      followups,
      date: s.date || '',
      saved: s,
      _chIdx: chapterOrder.has(textId) ? chapterOrder.get(textId) : chapterIds.length,
      _blkNum: blockNumber(block),
    });
  }

  out.sort((x, y) =>
    x._chIdx - y._chIdx
    || x._blkNum - y._blkNum
    || x.start - y.start
    || String(x.date || '').localeCompare(String(y.date || ''))
    || String(x.id).localeCompare(String(y.id)));
  return out;
}

/** Canonical Reader hash for a question item (used as link href before JS interception). */
export function questionHref(q) {
  if (!q) return '#library';
  if (q.two) return '#two/' + q.id;
  if (q.textId) return `#reader/${q.textId}${q.block ? '?at=' + q.block : ''}`;
  if (q.workId) return '#reader/' + q.workId;
  return '#library';
}
